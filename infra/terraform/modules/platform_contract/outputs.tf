output "project_name" {
  description = "Normalized platform project name."
  value       = var.project_name
}

output "environment" {
  description = "Normalized deployment environment."
  value       = var.environment
}

output "cloud" {
  description = "Cloud provider identifier."
  value       = var.cloud
}

output "cluster_endpoint" {
  description = "Normalized compute endpoint."
  value       = var.cluster_endpoint
}

output "registry_url" {
  description = "Normalized OCI container registry URL."
  value       = var.registry_url
}

output "vector_db_secret_arn_or_id" {
  description = "Normalized secret reference for pgvector credentials."
  value       = var.vector_db_secret_arn_or_id
}

output "event_bus_id" {
  description = "Normalized event bus identifier."
  value       = var.event_bus_id
}

output "otel_endpoint" {
  description = "Normalized OTel collector endpoint."
  value       = var.otel_endpoint
}

output "short_sha" {
  description = "Validated short commit SHA (<= 12 chars)."
  value       = var.short_sha
}

output "name_prefix" {
  description = "Consistent resource naming prefix."
  value       = local.name_prefix
}

output "common_labels" {
  description = "Consistent labels/tags map safe for AWS, GCP, and Kubernetes."
  value       = local.common_labels
}
