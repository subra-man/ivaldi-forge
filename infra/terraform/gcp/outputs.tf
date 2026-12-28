output "platform_contract" {
  description = "Normalized multi-cloud platform contract."
  value       = module.platform_contract
}

output "network_id" {
  description = "Platform VPC network ID."
  value       = google_compute_network.platform.id
}

output "workload_identity_provider" {
  description = "Full resource name of the GitHub OIDC WIF provider."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "github_deployer_service_account" {
  description = "Deployer service account email used by GitHub Actions WIF."
  value       = google_service_account.github_deployer.email
}

output "artifact_registry_url" {
  description = "Artifact Registry Docker repository base URL."
  value       = local.registry_url
}

output "gke_cluster_name" {
  description = "GKE Autopilot cluster name (empty when enable_gke = false)."
  value       = try(google_container_cluster.platform[0].name, "")
}

output "cloud_run_uri" {
  description = "Cloud Run v2 service URI (empty when enable_cloud_run = false)."
  value       = try(google_cloud_run_v2_service.node_gateway[0].uri, "")
}

output "sql_connection_name" {
  description = "Cloud SQL connection name (empty when enable_backing_services = false)."
  value       = try(google_sql_database_instance.pgvector[0].connection_name, "")
}

output "pubsub_topic_id" {
  description = "Primary Pub/Sub topic ID (empty when enable_backing_services = false)."
  value       = try(google_pubsub_topic.events[0].id, "")
}

output "pubsub_dlq_topic_id" {
  description = "Dead-letter Pub/Sub topic ID (empty when enable_backing_services = false)."
  value       = try(google_pubsub_topic.events_dlq[0].id, "")
}
