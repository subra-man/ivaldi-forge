variable "project_name" {
  description = "Short slug identifying the platform instance (e.g. ivaldi-forge)."
  type        = string
}

variable "environment" {
  description = "Target deployment environment (e.g. dev, staging, prod)."
  type        = string
}

variable "cloud" {
  description = "Cloud provider identifier enforcing parity across roots."
  type        = string

  validation {
    condition     = contains(["aws", "gcp", "local"], var.cloud)
    error_message = "cloud must be one of: aws, gcp, local."
  }
}

variable "cluster_endpoint" {
  description = "Primary Kubernetes or serverless runtime endpoint (empty string if compute flag disabled)."
  type        = string
  default     = ""
}

variable "registry_url" {
  description = "OCI container registry URL (ECR or Artifact Registry)."
  type        = string
}

variable "vector_db_secret_arn_or_id" {
  description = "Secrets Manager ARN or Secret Manager ID holding pgvector connection metadata."
  type        = string
  default     = ""
}

variable "event_bus_id" {
  description = "Primary asynchronous event bus identifier (SNS/SQS ARN or Pub/Sub topic ID)."
  type        = string
  default     = ""
}

variable "otel_endpoint" {
  description = "OpenTelemetry OTLP collector endpoint reachable by workloads."
  type        = string
  default     = "http://otel-collector:4317"
}

variable "short_sha" {
  description = "Commit SHA truncated to at most 12 characters for label compliance (<= 63 chars)."
  type        = string
  default     = "dev"

  validation {
    condition     = can(regex("^([0-9a-f]{7,12}|dev)$", var.short_sha))
    error_message = "short_sha must be 7-12 lowercase hex characters or 'dev'."
  }
}
