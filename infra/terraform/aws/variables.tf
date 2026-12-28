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

variable "aws_region" {
  description = "AWS region for platform resources."
  type        = string
  default     = "us-east-1"
}

variable "github_repo" {
  description = "GitHub repository allowed to assume the OIDC deployer role (owner/repo)."
  type        = string
  default     = "subra-man/ivaldi-forge"
}

variable "short_sha" {
  description = "12-char commit SHA used for image tags and labels."
  type        = string
  default     = "dev"

  validation {
    condition     = can(regex("^([0-9a-f]{7,12}|dev)$", var.short_sha))
    error_message = "short_sha must be 7-12 lowercase hex characters or 'dev'."
  }
}

variable "enable_eks" {
  description = "Provision EKS cluster resources."
  type        = bool
  default     = true
}

variable "enable_ecs_fargate" {
  description = "Provision ECS Fargate cluster, ALB, and reference service."
  type        = bool
  default     = true
}

variable "enable_backing_services" {
  description = "Provision RDS PostgreSQL (pgvector), SNS/SQS with DLQ, and Secrets Manager."
  type        = bool
  default     = true
}

variable "vpc_cidr" {
  description = "CIDR block for the platform VPC."
  type        = string
  default     = "10.20.0.0/16"
}

variable "public_subnet_cidrs" {
  description = "Public subnet CIDRs across two AZs."
  type        = list(string)
  default     = ["10.20.1.0/24", "10.20.2.0/24"]
}

variable "private_subnet_cidrs" {
  description = "Private subnet CIDRs across two AZs."
  type        = list(string)
  default     = ["10.20.11.0/24", "10.20.12.0/24"]
}

variable "availability_zones" {
  description = "Availability zones matching the subnet CIDRs."
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]
}

variable "eks_version" {
  description = "Kubernetes minor version for EKS."
  type        = string
  default     = "1.31"
}

variable "ecr_repositories" {
  description = "Container image repositories to create in ECR."
  type        = list(string)
  default = [
    "node-gateway",
    "python-agent",
    "rust-guardrail",
    "java-domain",
    "web-console",
  ]
}

variable "rds_instance_class" {
  description = "RDS instance class for PostgreSQL pgvector."
  type        = string
  default     = "db.t4g.micro"
}

variable "rds_skip_final_snapshot" {
  description = "Skip final RDS snapshot on destroy (set false in production)."
  type        = bool
  default     = true
}

variable "otel_endpoint" {
  description = "OpenTelemetry OTLP collector endpoint."
  type        = string
  default     = "http://otel-collector:4317"
}
