terraform {
  required_version = ">= 1.12"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  backend "s3" {
    region       = "us-east-1"
    key          = "projects/presswright.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = {
      Project   = "presswright"
      ManagedBy = "Terraform"
    }
  }
}

module "ctx" {
  source = "../../.ahara-tf-patterns/modules/platform-context"
}

# ── Database credentials (populated by ahara-db-migrate) ────────────────────

data "aws_ssm_parameter" "db_username" {
  name = "/ahara/db/presswright/username"
}

data "aws_ssm_parameter" "db_password" {
  name = "/ahara/db/presswright/password"
}

data "aws_ssm_parameter" "db_database" {
  name = "/ahara/db/presswright/database"
}

# ── Shared Yarnomancy data layer (same RDS instance + shared S3 art bucket) ─

data "aws_ssm_parameter" "yarn_db_username" {
  name = "/ahara/db/yarnomancy/username"
}

data "aws_ssm_parameter" "yarn_db_password" {
  name = "/ahara/db/yarnomancy/password"
}

data "aws_ssm_parameter" "yarn_db_database" {
  name = "/ahara/db/yarnomancy/database"
}

# ── Shared Ahara MCP auth endpoints (published by ahara-auth) ───────────────

data "aws_ssm_parameter" "agent_issuer" {
  name = "/ahara-auth/agent-issuer"
}

data "aws_ssm_parameter" "key_issuer" {
  name = "/ahara-auth/key-issuer"
}

data "aws_ssm_parameter" "key_jwks" {
  name = "/ahara-auth/key-jwks"
}

data "aws_ssm_parameter" "web_client_id" {
  name = "/ahara-auth/web-client-id"
}

locals {
  prefix        = "presswright"
  site_hostname = "presswright.ahara.io"
  api_hostname  = "api.presswright.ahara.io"
  worker_name   = "${local.prefix}-worker"

  api_db_env = {
    DB_HOST     = module.ctx.rds.address
    DB_PORT     = module.ctx.rds.port
    DB_NAME     = nonsensitive(data.aws_ssm_parameter.db_database.value)
    DB_USERNAME = nonsensitive(data.aws_ssm_parameter.db_username.value)
    DB_PASSWORD = nonsensitive(data.aws_ssm_parameter.db_password.value)
  }

  yarn_art_bucket = "yarnomancy-art-${data.aws_caller_identity.current.account_id}"

  yarn_data_env = {
    YARN_DB_NAME      = nonsensitive(data.aws_ssm_parameter.yarn_db_database.value)
    YARN_DB_USERNAME  = nonsensitive(data.aws_ssm_parameter.yarn_db_username.value)
    YARN_DB_PASSWORD  = nonsensitive(data.aws_ssm_parameter.yarn_db_password.value)
    YARN_ASSET_BUCKET = local.yarn_art_bucket
  }

  web_client_id = nonsensitive(data.aws_ssm_parameter.web_client_id.value)

  runtime_config = {
    staging         = true
    apiBaseUrl      = "https://${local.api_hostname}"
    mcpUrl          = "https://${local.api_hostname}/mcp"
    appBaseUrl      = "https://${local.site_hostname}"
    authIssuer      = module.ctx.cognito.issuer
    authDomain      = module.ctx.cognito.domain
    cognitoClientId = local.web_client_id
  }
}

# ── Studio API & MCP (ALB + Rust Lambda + CloudFront Edge) ─────────────────

module "api" {
  source   = "../../.ahara-tf-patterns/modules/alb-api"
  prefix   = local.prefix
  hostname = local.api_hostname

  vpc     = module.ctx.vpc
  alb     = module.ctx.alb
  cognito = module.ctx.cognito

  # The edge module below owns the api.presswright.ahara.io Route53 record.
  dns_record = false

  # RFC 9728 protected resource metadata read by chat agents after a 401 from /mcp.
  protected_resource = {
    priority             = 564
    resource             = "https://${local.api_hostname}/mcp"
    authorization_server = nonsensitive(data.aws_ssm_parameter.agent_issuer.value)
  }

  # Ahara API keys, swapped for JWTs by the edge module.
  key_auth = {
    issuer   = nonsensitive(data.aws_ssm_parameter.key_issuer.value)
    jwks     = nonsensitive(data.aws_ssm_parameter.key_jwks.value)
    audience = "https://${local.api_hostname}"
  }

  iam_policy = [jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = ["${aws_s3_bucket.assets.arn}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["arn:aws:s3:::${local.yarn_art_bucket}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = ["arn:aws:lambda:us-east-1:${data.aws_caller_identity.current.account_id}:function:${local.worker_name}"]
      },
    ]
  })]

  environment = merge(local.api_db_env, local.yarn_data_env, {
    ASSET_BUCKET    = aws_s3_bucket.assets.id
    APP_BASE_URL    = local.runtime_config.appBaseUrl
    WORKER_FUNCTION = local.worker_name
  })

  lambdas = {
    api = {
      binary                         = "${path.module}/../../target/lambda/presswright/bootstrap"
      memory_size                    = 1024
      timeout                        = 60
      reserved_concurrent_executions = 5
      routes = [
        {
          priority      = 562
          key_priority  = 560
          paths         = ["/api/*", "/media/*", "/proofs/*"]
          authenticated = true
          jwt_claims = [
            { name = "client_id", values = [local.web_client_id] },
            { name = "ahara_apps", format = "string-array", values = ["presswright"] },
            { name = "token_use", values = ["access"] },
          ]
        },
        {
          priority      = 563
          key_priority  = 561
          paths         = ["/mcp"]
          authenticated = true
          jwt_claims = [
            { name = "aud", values = ["https://${local.api_hostname}/mcp"] },
            { name = "ahara_apps", format = "string-array", values = ["presswright"] },
            { name = "token_use", values = ["access"] },
          ]
        },
      ]
    }
  }
}

# ── Native Serverless Composition & Export Worker Lambda (Node 24 ZIP) ─────

module "worker" {
  source                         = "../../.ahara-tf-patterns/modules/lambda"
  name                           = local.worker_name
  package_file                   = "${path.module}/../../dist-worker/worker.zip"
  runtime                        = "nodejs24.x"
  handler                        = "index.handler"
  role_arn                       = module.api.role_arn
  vpc                            = module.ctx.vpc
  timeout                        = 900
  memory_size                    = 3008
  ephemeral_storage              = 4096
  reserved_concurrent_executions = 4

  environment = merge(local.api_db_env, local.yarn_data_env, {
    ASSET_BUCKET = aws_s3_bucket.assets.id
  })
}

# CloudFront in front of the API: swaps Ahara API keys, adds WWW-Authenticate on
# ALB 401s for MCP OAuth discovery, and owns the api.presswright.ahara.io DNS record.
module "edge" {
  source = "../../.ahara-tf-patterns/modules/edge"

  hostname        = local.api_hostname
  certificate_arn = module.api.certificate_arn
  alb             = module.ctx.alb
}

module "frontend" {
  source         = "../../.ahara-tf-patterns/modules/website"
  prefix         = local.prefix
  hostname       = local.site_hostname
  site_directory = "${path.module}/../../dist"
  runtime_config = local.runtime_config
}

output "studio" { value = local.runtime_config.appBaseUrl }
output "mcp" { value = local.runtime_config.mcpUrl }
