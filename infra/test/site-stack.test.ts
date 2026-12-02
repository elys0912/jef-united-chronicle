import { test } from 'node:test';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { SiteStack } from '../lib/site-stack.ts';

const template = Template.fromStack(
  new SiteStack(new cdk.App(), 'Test', {
    env: { account: '111111111111', region: 'us-east-1' },
    domainName: 'chronicle.example.com',
    hostedZoneId: 'Z0000000000000',
    zoneName: 'example.com',
    oidcProviderArn: 'arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com',
    githubSubject: 'repo:owner/jef-united-chronicle:environment:production',
  }),
);

test('バケットはどちらも公開しない', () => {
  template.allResourcesProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
});

test('ログは 90 日で消える', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    LifecycleConfiguration: { Rules: [Match.objectLike({ ExpirationInDays: 90, Status: 'Enabled' })] },
  });
});

test('配信は https に寄せ、標準ログを取る', () => {
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({
      Aliases: ['chronicle.example.com'],
      Logging: Match.objectLike({ Bucket: Match.anyValue() }),
      DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
    }),
  });
});

test('公開用のロールは指定した sub の実行だけが引き受けられる', () => {
  template.hasResourceProperties('AWS::IAM::Role', {
    AssumeRolePolicyDocument: {
      Statement: [
        Match.objectLike({
          Action: 'sts:AssumeRoleWithWebIdentity',
          Condition: {
            StringEquals: {
              'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
              'token.actions.githubusercontent.com:sub': 'repo:owner/jef-united-chronicle:environment:production',
            },
          },
        }),
      ],
    },
  });
});
