locals {
  name_prefix = "${var.project_name}-${var.environment}"

  common_labels = {
    project     = var.project_name
    environment = var.environment
    cloud       = var.cloud
    commit_sha  = var.short_sha
    managed_by  = "terraform"
  }
}
