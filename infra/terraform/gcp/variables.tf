variable "project_id" {
  description = "GCP project ID."
  type        = string
  default     = "replace-with-gcp-project-id"
}

variable "project_name" {
  description = "Platform project slug."
  type        = string
  default     = "ivaldi-forge"
}

variable "environment" {
  description = "Deployment environment."
  type        = string
  default     = "dev"
}

variable "region" {
  description = "GCP region for regional resources."
  type        = string
  default     = "us-central1"
}

variable "github_repo" {
  description = "GitHub repository allowed to federate via WIF (owner/repo)."
  type        = string
  default     = "subra-man/ivaldi-forge"
}

variable "short_sha" {
  description = "12-char commit SHA used for image tags and Cloud Run commit-sha labels."
  type        = string
  default     = "dev"

  validation {
    condition     = can(regex("^([0-9a-f]{7,12}|dev)$", var.short_sha))
    error_message = "short_sha must be 7-12 lowercase hex characters or 'dev'."
  }
}

variable "enable_gke" {
  description = "Provision GKE Autopilot cluster."
  type        = bool
  default     = true
}

variable "enable_cloud_run" {
  description = "Provision Cloud Run v2 reference service with candidate traffic support."
  type        = bool
  default     = true
}

variable "enable_backing_services" {
  description = "Provision Cloud SQL PostgreSQL 16, Pub/Sub topic/subscription/DLQ, and Secret Manager."
  type        = bool
  default     = true
}

variable "subnet_cidr" {
  description = "Primary CIDR range for the platform VPC subnet."
  type        = string
  default     = "10.30.0.0/20"
}

variable "sql_tier" {
  description = "Cloud SQL machine tier."
  type        = string
  default     = "db-f1-micro"
}

variable "deletion_protection" {
  description = "Enable deletion protection for GKE, Cloud Run, and Cloud SQL (set true in prod)."
  type        = bool
  default     = false
}

variable "candidate_revision" {
  description = "Optional Cloud Run revision name receiving 0% canary traffic under the 'candidate' tag."
  type        = string
  default     = ""
}

variable "otel_endpoint" {
  description = "OpenTelemetry OTLP collector endpoint."
  type        = string
  default     = "http://otel-collector:4317"
}
