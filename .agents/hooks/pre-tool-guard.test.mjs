import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const guardPath = path.join(__dirname, 'pre-tool-guard.mjs');

function runGuard(payload) {
  const out = execFileSync(process.execPath, [guardPath], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
  });
  return JSON.parse(out.trim());
}

function cmd(command) {
  return runGuard({ toolCall: { args: { CommandLine: command } } });
}

function fileRead(filePath) {
  return runGuard({ toolCall: { args: { Path: filePath } } });
}

describe('pre-tool-guard: git push', () => {
  it('blocks direct push to main and master', () => {
    assert.equal(cmd('git push origin main').decision, 'deny');
    assert.equal(cmd('git push origin master').decision, 'deny');
    assert.equal(cmd('git push origin HEAD:refs/heads/main').decision, 'deny');
    assert.equal(cmd('git -C /repo push origin +main').decision, 'deny');
  });

  it('blocks non-lease force push', () => {
    assert.equal(cmd('git push --force origin feat/x').decision, 'deny');
    assert.equal(cmd('git push -f origin feat/x').decision, 'deny');
  });

  it('allows feature branch pushes and --force-with-lease', () => {
    assert.equal(cmd('git push -u origin feat/agentic-rag').decision, 'allow');
    assert.equal(cmd('git push --force-with-lease origin feat/agentic-rag').decision, 'allow');
  });
});

describe('pre-tool-guard: cloud & IaC destructive ops', () => {
  it('blocks gcloud delete', () => {
    assert.equal(cmd('gcloud run services delete api --region=us-central1').decision, 'deny');
    assert.equal(cmd('bash -c "gcloud container clusters delete prod"').decision, 'deny');
  });

  it('blocks aws destructive commands', () => {
    assert.equal(cmd('aws ec2 terminate-instances --instance-ids i-123').decision, 'deny');
    assert.equal(cmd('aws s3api delete-bucket --bucket prod-data').decision, 'deny');
    assert.equal(cmd('aws s3 rb s3://prod-data --force').decision, 'deny');
  });

  it('blocks terraform and tofu destroy', () => {
    assert.equal(cmd('terraform destroy -auto-approve').decision, 'deny');
    assert.equal(cmd('terraform -chdir=infra/terraform/aws destroy').decision, 'deny');
    assert.equal(cmd('tofu destroy').decision, 'deny');
  });

  it('blocks dangerous kubectl delete and helm uninstall', () => {
    assert.equal(cmd('kubectl delete namespace prod').decision, 'deny');
    assert.equal(cmd('kubectl delete ns staging').decision, 'deny');
    assert.equal(cmd('kubectl delete pvc data-0').decision, 'deny');
    assert.equal(cmd('kubectl delete pv pv-0').decision, 'deny');
    assert.equal(cmd('kubectl delete cluster prod').decision, 'deny');
    assert.equal(cmd('kubectl delete pods --all').decision, 'deny');
    assert.equal(cmd('helm uninstall ivaldi -n prod').decision, 'deny');
  });

  it('allows safe cloud, IaC, k8s, and helm reads/plans', () => {
    assert.equal(cmd('gcloud run services list').decision, 'allow');
    assert.equal(cmd('aws s3 ls').decision, 'allow');
    assert.equal(cmd('terraform validate').decision, 'allow');
    assert.equal(cmd('kubectl delete pod my-ephemeral-pod').decision, 'allow');
    assert.equal(cmd('helm template ivaldi infra/helm/platform').decision, 'allow');
  });
});

describe('pre-tool-guard: destructive rm', () => {
  it('blocks recursive rm on dangerous roots', () => {
    assert.equal(cmd('rm -rf /').decision, 'deny');
    assert.equal(cmd('rm -rf ~').decision, 'deny');
    assert.equal(cmd('rm -rf $HOME').decision, 'deny');
    assert.equal(cmd('rm -rf ..').decision, 'deny');
    assert.equal(cmd('rm -rf .git').decision, 'deny');
    assert.equal(cmd('rm -r -f ./.git').decision, 'deny');
  });

  it('allows cleaning build directories', () => {
    assert.equal(cmd('rm -rf dist').decision, 'allow');
    assert.equal(cmd('rm -rf .worktrees/feat-1').decision, 'allow');
  });
});

describe('pre-tool-guard: secret access', () => {
  it('blocks secret files via shell or read tools', () => {
    assert.equal(cmd('cat .env').decision, 'deny');
    assert.equal(cmd('cat .env.production').decision, 'deny');
    assert.equal(cmd('cat infra/terraform/aws/terraform.tfstate').decision, 'deny');
    assert.equal(cmd('cat infra/terraform/aws/terraform.tfstate.backup').decision, 'deny');
    assert.equal(cmd('cat infra/terraform/aws/prod.tfvars').decision, 'deny');
    assert.equal(cmd('cat ~/.config/gcloud/application_default_credentials.json').decision, 'deny');
    assert.equal(cmd('cat /tmp/my-service-account.json').decision, 'deny');
    assert.equal(cmd('cat ~/.aws/credentials').decision, 'deny');
    assert.equal(cmd('cat ~/.kube/kubeconfig').decision, 'deny');
    assert.equal(cmd('cat ~/.ssh/id_rsa').decision, 'deny');
    assert.equal(cmd('cat ~/.ssh/id_ed25519').decision, 'deny');
    assert.equal(cmd('cat server.pem').decision, 'deny');
    assert.equal(fileRead('/repo/.env.local').decision, 'deny');
    assert.equal(fileRead('/repo/infra/terraform/gcp/prod.tfvars').decision, 'deny');
  });

  it('allows safe templates and examples', () => {
    assert.equal(cmd('cat .env.example').decision, 'allow');
    assert.equal(cmd('cat .env.sample').decision, 'allow');
    assert.equal(cmd('cat .env.template').decision, 'allow');
    assert.equal(cmd('cat infra/terraform/aws/terraform.tfvars.example').decision, 'allow');
    assert.equal(fileRead('/repo/.env.example').decision, 'allow');
    assert.equal(fileRead('/repo/infra/terraform/gcp/terraform.tfvars.example').decision, 'allow');
  });
});

describe('pre-tool-guard: nested subshells and wrappers', () => {
  it('blocks commands hidden in substitutions, eval, sudo, and pipelines', () => {
    assert.equal(cmd('echo $(cat .env)').decision, 'deny');
    assert.equal(cmd('eval "git push origin main"').decision, 'deny');
    assert.equal(cmd('sudo rm -rf /').decision, 'deny');
    assert.equal(cmd('echo ok && terraform destroy').decision, 'deny');
    assert.equal(cmd('sh -c "aws ec2 terminate-instances --instance-ids i-1"').decision, 'deny');
    assert.equal(cmd('cat `echo .env`').decision, 'deny');
  });

  it('handles Claude tool_input.command format and empty inputs', () => {
    assert.equal(runGuard({ tool_input: { command: 'git push origin main' } }).decision, 'deny');
    assert.equal(runGuard({ tool_input: { command: 'ls -la' } }).decision, 'allow');
    assert.equal(runGuard({}).decision, 'allow');
  });
});
