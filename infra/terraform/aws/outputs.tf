output "platform_contract" {
  description = "Normalized multi-cloud platform contract."
  value       = module.platform_contract
}

output "vpc_id" {
  description = "Platform VPC ID."
  value       = aws_vpc.platform.id
}

output "github_deployer_role_arn" {
  description = "IAM role ARN assumed by GitHub Actions OIDC."
  value       = aws_iam_role.github_deployer.arn
}

output "ecr_repository_urls" {
  description = "Map of service name to ECR repository URL."
  value       = { for k, v in aws_ecr_repository.services : k => v.repository_url }
}

output "eks_cluster_name" {
  description = "EKS cluster name (empty when enable_eks = false)."
  value       = try(aws_eks_cluster.platform[0].name, "")
}

output "ecs_cluster_name" {
  description = "ECS Fargate cluster name (empty when enable_ecs_fargate = false)."
  value       = try(aws_ecs_cluster.platform[0].name, "")
}

output "ecs_alb_dns_name" {
  description = "ALB DNS name fronting ECS Fargate (empty when enable_ecs_fargate = false)."
  value       = try(aws_lb.platform[0].dns_name, "")
}

output "rds_endpoint" {
  description = "RDS PostgreSQL endpoint (empty when enable_backing_services = false)."
  value       = try(aws_db_instance.pgvector[0].endpoint, "")
}

output "sqs_queue_url" {
  description = "Primary SQS queue URL (empty when enable_backing_services = false)."
  value       = try(aws_sqs_queue.events[0].url, "")
}

output "sqs_dlq_url" {
  description = "SQS dead-letter queue URL (empty when enable_backing_services = false)."
  value       = try(aws_sqs_queue.events_dlq[0].url, "")
}
