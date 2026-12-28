locals {
  name_prefix = "${var.project_name}-${var.environment}"

  registry_url = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.platform.repository_id}"

  common_labels = {
    project     = var.project_name
    environment = var.environment
    cloud       = "gcp"
    commit-sha  = var.short_sha
    managed-by  = "terraform"
  }
}

# -----------------------------------------------------------------------------
# Networking Blueprint (VPC + Subnet)
# -----------------------------------------------------------------------------

resource "google_compute_network" "platform" {
  name                    = "${local.name_prefix}-vpc"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "platform" {
  name                     = "${local.name_prefix}-subnet"
  ip_cidr_range            = var.subnet_cidr
  region                   = var.region
  network                  = google_compute_network.platform.id
  private_ip_google_access = true
}

# -----------------------------------------------------------------------------
# Container Registry (Artifact Registry + keep-5 cleanup policy)
# -----------------------------------------------------------------------------

resource "google_artifact_registry_repository" "platform" {
  location      = var.region
  repository_id = var.project_name
  description   = "OCI container images for Ivaldi Forge services"
  format        = "DOCKER"
  labels        = local.common_labels

  cleanup_policies {
    id     = "keep-last-5"
    action = "KEEP"

    most_recent_versions {
      keep_count = 5
    }
  }

  cleanup_policies {
    id     = "delete-older-30d"
    action = "DELETE"

    condition {
      older_than = "2592000s"
    }
  }
}

# -----------------------------------------------------------------------------
# GitHub Actions Workload Identity Federation (WIF) + Deployer Service Account
# -----------------------------------------------------------------------------

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "${substr(local.name_prefix, 0, 24)}-gh-pool"
  display_name              = "GitHub Actions Pool"
  description               = "Keyless OIDC federation for ${var.github_repo}"
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC Provider"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.actor"      = "assertion.actor"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }

  attribute_condition = "assertion.repository == '${var.github_repo}'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "github_deployer" {
  account_id   = substr("${local.name_prefix}-gh", 0, 30)
  display_name = "Ivaldi Forge GitHub Deployer"
}

resource "google_service_account_iam_member" "github_wif_user" {
  service_account_id = google_service_account.github_deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repo}"
}

resource "google_project_iam_member" "deployer_ar_writer" {
  project = var.project_id
  role    = "roles/artifactregistry.writer"
  member  = "serviceAccount:${google_service_account.github_deployer.email}"
}

resource "google_project_iam_member" "deployer_run_admin" {
  count = var.enable_cloud_run ? 1 : 0

  project = var.project_id
  role    = "roles/run.admin"
  member  = "serviceAccount:${google_service_account.github_deployer.email}"
}

resource "google_project_iam_member" "deployer_gke_dev" {
  count = var.enable_gke ? 1 : 0

  project = var.project_id
  role    = "roles/container.developer"
  member  = "serviceAccount:${google_service_account.github_deployer.email}"
}

# -----------------------------------------------------------------------------
# GKE Autopilot Cluster (optional: enable_gke)
# -----------------------------------------------------------------------------

resource "google_container_cluster" "platform" {
  count = var.enable_gke ? 1 : 0

  name                = "${local.name_prefix}-gke"
  location            = var.region
  enable_autopilot    = true
  network             = google_compute_network.platform.id
  subnetwork          = google_compute_subnetwork.platform.id
  deletion_protection = var.deletion_protection
  resource_labels     = local.common_labels

  workload_identity_config {
    workload_pool = "${var.project_id}.svc.id.goog"
  }
}

# -----------------------------------------------------------------------------
# Cloud Run v2 Service with /health probe & candidate tag (optional)
# -----------------------------------------------------------------------------

resource "google_cloud_run_v2_service" "node_gateway" {
  count = var.enable_cloud_run ? 1 : 0

  name                = "${local.name_prefix}-node-gateway"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = var.deletion_protection
  labels              = local.common_labels

  template {
    labels = local.common_labels

    scaling {
      min_instance_count = 0
      max_instance_count = 10
    }

    containers {
      image = "${local.registry_url}/node-gateway:${var.short_sha}"

      ports {
        container_port = 8080
      }

      env {
        name  = "COMMIT_SHA"
        value = var.short_sha
      }

      env {
        name  = "OTEL_EXPORTER_OTLP_ENDPOINT"
        value = var.otel_endpoint
      }

      startup_probe {
        http_get {
          path = "/health"
          port = 8080
        }
        initial_delay_seconds = 2
        period_seconds        = 5
        failure_threshold     = 6
      }

      liveness_probe {
        http_get {
          path = "/health"
          port = 8080
        }
        period_seconds    = 15
        failure_threshold = 3
      }
    }
  }

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  dynamic "traffic" {
    for_each = var.candidate_revision != "" ? [var.candidate_revision] : []
    content {
      type     = "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION"
      revision = traffic.value
      percent  = 0
      tag      = "candidate"
    }
  }
}

# -----------------------------------------------------------------------------
# Backing Services: Cloud SQL PostgreSQL 16, Pub/Sub + DLQ, Secret Manager
# -----------------------------------------------------------------------------

resource "google_sql_database_instance" "pgvector" {
  count = var.enable_backing_services ? 1 : 0

  name                = "${local.name_prefix}-pgvector"
  database_version    = "POSTGRES_16"
  region              = var.region
  deletion_protection = var.deletion_protection

  settings {
    tier        = var.sql_tier
    user_labels = local.common_labels

    ip_configuration {
      ipv4_enabled = true
    }
  }
}

resource "google_sql_database" "ivaldi" {
  count = var.enable_backing_services ? 1 : 0

  name     = "ivaldi"
  instance = google_sql_database_instance.pgvector[0].name
}

resource "google_secret_manager_secret" "vector_db" {
  count = var.enable_backing_services ? 1 : 0

  secret_id = "${local.name_prefix}-pgvector"
  labels    = local.common_labels

  replication {
    auto {}
  }
}

resource "google_pubsub_topic" "events" {
  count = var.enable_backing_services ? 1 : 0

  name   = "${local.name_prefix}-events"
  labels = local.common_labels
}

resource "google_pubsub_topic" "events_dlq" {
  count = var.enable_backing_services ? 1 : 0

  name   = "${local.name_prefix}-events-dlq"
  labels = local.common_labels
}

resource "google_pubsub_subscription" "events_sub" {
  count = var.enable_backing_services ? 1 : 0

  name   = "${local.name_prefix}-events-sub"
  topic  = google_pubsub_topic.events[0].id
  labels = local.common_labels

  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.events_dlq[0].id
    max_delivery_attempts = 5
  }
}

# -----------------------------------------------------------------------------
# Normalized Multi-Cloud Contract
# -----------------------------------------------------------------------------

module "platform_contract" {
  source = "../modules/platform_contract"

  project_name = var.project_name
  environment  = var.environment
  cloud        = "gcp"
  cluster_endpoint = coalesce(
    one(google_container_cluster.platform[*].endpoint),
    one(google_cloud_run_v2_service.node_gateway[*].uri),
    ""
  )
  registry_url               = local.registry_url
  vector_db_secret_arn_or_id = coalesce(one(google_secret_manager_secret.vector_db[*].id), "")
  event_bus_id               = coalesce(one(google_pubsub_topic.events[*].id), "")
  otel_endpoint              = var.otel_endpoint
  short_sha                  = var.short_sha
}
