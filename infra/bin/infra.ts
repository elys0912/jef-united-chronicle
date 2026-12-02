import * as cdk from 'aws-cdk-lib';
import { SiteStack } from '../lib/site-stack.ts';

// ドメインやアカウントの値は repo に書かない（public の repo のため）。デプロイする人が環境変数で渡す
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が無い`);
  return value;
}

const app = new cdk.App();
new SiteStack(app, 'JefChronicleSite', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  domainName: required('SITE_DOMAIN'),
  hostedZoneId: required('HOSTED_ZONE_ID'),
  zoneName: required('ZONE_NAME'),
  oidcProviderArn: required('GITHUB_OIDC_PROVIDER_ARN'),
  githubSubject: required('GITHUB_OIDC_SUBJECT'),
});
