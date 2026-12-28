locals {
  name_prefix = "${var.project_name}-${var.environment}"

  ecr_lifecycle_policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Keep last 5 tagged or untagged images per repository"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = 5
        }
        action = {
          type = "expire"
        }
      }
    ]
  })
}

# -----------------------------------------------------------------------------
# Networking Blueprint (VPC + Public/Private Subnets)
# -----------------------------------------------------------------------------

resource "aws_vpc" "platform" {
  cidr_block           = var.vpc_cidr
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = {
    Name = "${local.name_prefix}-vpc"
  }
}

resource "aws_internet_gateway" "platform" {
  vpc_id = aws_vpc.platform.id

  tags = {
    Name = "${local.name_prefix}-igw"
  }
}

resource "aws_subnet" "public" {
  count = length(var.public_subnet_cidrs)

  vpc_id                  = aws_vpc.platform.id
  cidr_block              = var.public_subnet_cidrs[count.index]
  availability_zone       = var.availability_zones[count.index]
  map_public_ip_on_launch = true

  tags = {
    Name                     = "${local.name_prefix}-public-${count.index + 1}"
    "kubernetes.io/role/elb" = "1"
  }
}

resource "aws_subnet" "private" {
  count = length(var.private_subnet_cidrs)

  vpc_id            = aws_vpc.platform.id
  cidr_block        = var.private_subnet_cidrs[count.index]
  availability_zone = var.availability_zones[count.index]

  tags = {
    Name                              = "${local.name_prefix}-private-${count.index + 1}"
    "kubernetes.io/role/internal-elb" = "1"
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.platform.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.platform.id
  }

  tags = {
    Name = "${local.name_prefix}-public-rt"
  }
}

resource "aws_route_table_association" "public" {
  count = length(aws_subnet.public)

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# -----------------------------------------------------------------------------
# Container Registry (ECR + keep-5 lifecycle policy)
# -----------------------------------------------------------------------------

resource "aws_ecr_repository" "services" {
  for_each = toset(var.ecr_repositories)

  name                 = "${var.project_name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

resource "aws_ecr_lifecycle_policy" "services" {
  for_each = aws_ecr_repository.services

  repository = each.value.name
  policy     = local.ecr_lifecycle_policy
}

# -----------------------------------------------------------------------------
# GitHub Actions Keyless OIDC Provider + Least-Privilege Deployer Role
# -----------------------------------------------------------------------------

resource "aws_iam_openid_connect_provider" "github" {
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

data "aws_iam_policy_document" "github_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repo}:*"]
    }
  }
}

resource "aws_iam_role" "github_deployer" {
  name               = "${local.name_prefix}-gh-deployer"
  assume_role_policy = data.aws_iam_policy_document.github_assume_role.json
}

data "aws_iam_policy_document" "github_deployer" {
  statement {
    sid     = "EcrAuth"
    effect  = "Allow"
    actions = ["ecr:GetAuthorizationToken"]
    resources = [
      "*",
    ]
  }

  statement {
    sid    = "EcrPushPull"
    effect = "Allow"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:CompleteLayerUpload",
      "ecr:DescribeImages",
      "ecr:GetDownloadUrlForLayer",
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
    ]
    resources = [for repo in aws_ecr_repository.services : repo.arn]
  }

  dynamic "statement" {
    for_each = var.enable_eks ? [1] : []
    content {
      sid       = "EksDescribe"
      effect    = "Allow"
      actions   = ["eks:DescribeCluster"]
      resources = [aws_eks_cluster.platform[0].arn]
    }
  }

  dynamic "statement" {
    for_each = var.enable_ecs_fargate ? [1] : []
    content {
      sid    = "EcsDeploy"
      effect = "Allow"
      actions = [
        "ecs:DescribeServices",
        "ecs:DescribeTaskDefinition",
        "ecs:RegisterTaskDefinition",
        "ecs:UpdateService",
      ]
      resources = ["*"]
    }
  }
}

resource "aws_iam_role_policy" "github_deployer" {
  name   = "${local.name_prefix}-gh-deployer-policy"
  role   = aws_iam_role.github_deployer.id
  policy = data.aws_iam_policy_document.github_deployer.json
}

# -----------------------------------------------------------------------------
# EKS Cluster (optional: enable_eks)
# -----------------------------------------------------------------------------

data "aws_iam_policy_document" "eks_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "eks_cluster" {
  count = var.enable_eks ? 1 : 0

  name               = "${local.name_prefix}-eks-cluster-role"
  assume_role_policy = data.aws_iam_policy_document.eks_assume_role.json
}

resource "aws_iam_role_policy_attachment" "eks_cluster_policy" {
  count = var.enable_eks ? 1 : 0

  role       = aws_iam_role.eks_cluster[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy"
}

resource "aws_eks_cluster" "platform" {
  count = var.enable_eks ? 1 : 0

  name     = "${local.name_prefix}-eks"
  role_arn = aws_iam_role.eks_cluster[0].arn
  version  = var.eks_version

  vpc_config {
    subnet_ids              = concat(aws_subnet.private[*].id, aws_subnet.public[*].id)
    endpoint_private_access = true
    endpoint_public_access  = true
  }

  access_config {
    authentication_mode = "API_AND_CONFIG_MAP"
  }

  depends_on = [aws_iam_role_policy_attachment.eks_cluster_policy]
}

# -----------------------------------------------------------------------------
# ECS Fargate Cluster + ALB /health Target Group (optional: enable_ecs_fargate)
# -----------------------------------------------------------------------------

resource "aws_ecs_cluster" "platform" {
  count = var.enable_ecs_fargate ? 1 : 0

  name = "${local.name_prefix}-ecs"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

data "aws_iam_policy_document" "ecs_task_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ecs_execution" {
  count = var.enable_ecs_fargate ? 1 : 0

  name               = "${local.name_prefix}-ecs-exec-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_task_assume_role.json
}

resource "aws_iam_role_policy_attachment" "ecs_execution_policy" {
  count = var.enable_ecs_fargate ? 1 : 0

  role       = aws_iam_role.ecs_execution[0].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "ecs_task" {
  count = var.enable_ecs_fargate ? 1 : 0

  name               = "${local.name_prefix}-ecs-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_task_assume_role.json
}

resource "aws_security_group" "alb" {
  count = var.enable_ecs_fargate ? 1 : 0

  name        = "${local.name_prefix}-alb-sg"
  description = "Ingress security group for ECS Fargate ALB"
  vpc_id      = aws_vpc.platform.id

  ingress {
    description = "HTTP ingress"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "Outbound to VPC workloads"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "ecs_service" {
  count = var.enable_ecs_fargate ? 1 : 0

  name        = "${local.name_prefix}-ecs-svc-sg"
  description = "Allow ALB traffic to ECS Fargate port 8080"
  vpc_id      = aws_vpc.platform.id

  ingress {
    description     = "HTTP from ALB"
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.alb[0].id]
  }

  egress {
    description = "Outbound traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_lb" "platform" {
  count = var.enable_ecs_fargate ? 1 : 0

  name               = substr("${local.name_prefix}-alb", 0, 32)
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb[0].id]
  subnets            = aws_subnet.public[*].id
}

resource "aws_lb_target_group" "node_gateway" {
  count = var.enable_ecs_fargate ? 1 : 0

  name        = substr("${local.name_prefix}-gw-tg", 0, 32)
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.platform.id

  health_check {
    enabled             = true
    path                = "/health"
    protocol            = "HTTP"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "http" {
  count = var.enable_ecs_fargate ? 1 : 0

  load_balancer_arn = aws_lb.platform[0].arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.node_gateway[0].arn
  }
}

resource "aws_ecs_task_definition" "node_gateway" {
  count = var.enable_ecs_fargate ? 1 : 0

  family                   = "${local.name_prefix}-node-gateway"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.ecs_execution[0].arn
  task_role_arn            = aws_iam_role.ecs_task[0].arn

  container_definitions = jsonencode([
    {
      name      = "node-gateway"
      image     = "${aws_ecr_repository.services["node-gateway"].repository_url}:${var.short_sha}"
      essential = true
      user      = "10001"
      portMappings = [
        {
          containerPort = 8080
          protocol      = "tcp"
        }
      ]
      environment = [
        {
          name  = "PORT"
          value = "8080"
        },
        {
          name  = "COMMIT_SHA"
          value = var.short_sha
        },
        {
          name  = "OTEL_EXPORTER_OTLP_ENDPOINT"
          value = var.otel_endpoint
        }
      ]
    }
  ])
}

resource "aws_ecs_service" "node_gateway" {
  count = var.enable_ecs_fargate ? 1 : 0

  name            = "${local.name_prefix}-node-gateway"
  cluster         = aws_ecs_cluster.platform[0].id
  task_definition = aws_ecs_task_definition.node_gateway[0].arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.ecs_service[0].id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.node_gateway[0].arn
    container_name   = "node-gateway"
    container_port   = 8080
  }

  depends_on = [aws_lb_listener.http]
}

# -----------------------------------------------------------------------------
# Backing Services: RDS PostgreSQL (pgvector), SNS/SQS + DLQ, Secrets Manager
# -----------------------------------------------------------------------------

resource "aws_db_subnet_group" "platform" {
  count = var.enable_backing_services ? 1 : 0

  name       = "${local.name_prefix}-db-subnets"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_security_group" "rds" {
  count = var.enable_backing_services ? 1 : 0

  name        = "${local.name_prefix}-rds-sg"
  description = "PostgreSQL pgvector access inside platform VPC"
  vpc_id      = aws_vpc.platform.id

  ingress {
    description = "PostgreSQL from VPC CIDR"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }

  egress {
    description = "Outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_db_instance" "pgvector" {
  count = var.enable_backing_services ? 1 : 0

  identifier                  = "${local.name_prefix}-pgvector"
  engine                      = "postgres"
  engine_version              = "16"
  instance_class              = var.rds_instance_class
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  db_name                     = "ivaldi"
  username                    = "ivaldi_admin"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.platform[0].name
  vpc_security_group_ids      = [aws_security_group.rds[0].id]
  publicly_accessible         = false
  multi_az                    = false
  skip_final_snapshot         = var.rds_skip_final_snapshot
}

resource "aws_secretsmanager_secret" "vector_db" {
  count = var.enable_backing_services ? 1 : 0

  name                    = "${var.project_name}/${var.environment}/pgvector"
  description             = "Metadata and connection reference for Ivaldi Forge RDS pgvector."
  recovery_window_in_days = 7
}

resource "aws_sns_topic" "events" {
  count = var.enable_backing_services ? 1 : 0

  name = "${local.name_prefix}-events"
}

resource "aws_sqs_queue" "events_dlq" {
  count = var.enable_backing_services ? 1 : 0

  name                      = "${local.name_prefix}-events-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "events" {
  count = var.enable_backing_services ? 1 : 0

  name                    = "${local.name_prefix}-events"
  sqs_managed_sse_enabled = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.events_dlq[0].arn
    maxReceiveCount     = 5
  })
}

resource "aws_sns_topic_subscription" "events_sqs" {
  count = var.enable_backing_services ? 1 : 0

  topic_arn = aws_sns_topic.events[0].arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.events[0].arn
}

# -----------------------------------------------------------------------------
# Normalized Multi-Cloud Contract
# -----------------------------------------------------------------------------

module "platform_contract" {
  source = "../modules/platform_contract"

  project_name = var.project_name
  environment  = var.environment
  cloud        = "aws"
  cluster_endpoint = coalesce(
    one(aws_eks_cluster.platform[*].endpoint),
    one(aws_lb.platform[*].dns_name),
    ""
  )
  registry_url               = dirname(aws_ecr_repository.services["node-gateway"].repository_url)
  vector_db_secret_arn_or_id = coalesce(one(aws_secretsmanager_secret.vector_db[*].arn), "")
  event_bus_id               = coalesce(one(aws_sns_topic.events[*].arn), "")
  otel_endpoint              = var.otel_endpoint
  short_sha                  = var.short_sha
}
