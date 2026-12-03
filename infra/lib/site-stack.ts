import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';

export interface SiteStackProps extends cdk.StackProps {
  /** サイトのドメイン（サブドメイン込み） */
  readonly domainName: string;
  /** 既存のホストゾーン */
  readonly hostedZoneId: string;
  readonly zoneName: string;
  /** アカウントに既にある GitHub の OIDC プロバイダの ARN（1 アカウントに 1 つしか作れない） */
  readonly oidcProviderArn: string;
  /** 公開用のロールを引き受けられる OIDC トークンの sub。repo を作ったあと gh api で形式を確かめて渡す */
  readonly githubSubject: string;
}

/**
 * 静的なサイトの配信（ADR 0001）、CloudFront の標準ログ（ADR 0009）、GitHub Actions の公開用のロール（ADR 0008）。
 * CloudFront の証明書は us-east-1 に置く決まりなので、スタックごと us-east-1 に置く。
 * このスタック自体は手元から cdk deploy する。Actions のロールはサイトの中身を置き換えるだけで、スタックは変えられない
 */
export class SiteStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: SiteStackProps) {
    super(scope, id, props);

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: props.hostedZoneId,
      zoneName: props.zoneName,
    });

    const certificate = new acm.Certificate(this, 'Certificate', {
      domainName: props.domainName,
      validation: acm.CertificateValidation.fromDns(zone),
    });

    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
    });

    // 標準ログには見に来た人の IP アドレスが入るので、90 日で消す（ADR 0009）。
    // CloudFront の標準ログは ACL で書き込むため、ACL を使える所有権の設定にする
    const logBucket = new s3.Bucket(this, 'LogBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_PREFERRED,
      lifecycleRules: [{ expiration: cdk.Duration.days(90) }],
    });

    // /seasons/ のような末尾が / の URL を、S3 の /seasons/index.html に読み替える
    const indexRewrite = new cloudfront.Function(this, 'IndexRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  if (request.uri.endsWith('/')) {
    request.uri += 'index.html';
  } else if (!request.uri.split('/').pop().includes('.')) {
    request.uri += '/index.html';
  }
  return request;
}`),
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      domainNames: [props.domainName],
      certificate,
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      enableLogging: true,
      logBucket,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [{ function: indexRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      // OAC に ListBucket を渡していないので、S3 は無いキーに 404 でなく 403 を返す。
      // それを 404 に変え、Astro が作る /404.html を返す
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 404,
          responsePagePath: '/404.html',
          // ページを足したとき、古い 404 が長く残らないよう短くする
          ttl: cdk.Duration.minutes(1),
        },
      ],
    });

    for (const [id, recordClass] of [
      ['AliasA', route53.ARecord],
      ['AliasAAAA', route53.AaaaRecord],
    ] as const) {
      new recordClass(this, id, {
        zone,
        recordName: props.domainName,
        target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
      });
    }

    const publishRole = new iam.Role(this, 'PublishRole', {
      description: 'Assumed by GitHub Actions on main to upload the site and invalidate the cache',
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(props.oidcProviderArn, {
        StringEquals: {
          [`${GITHUB_OIDC_HOST}:aud`]: 'sts.amazonaws.com',
          [`${GITHUB_OIDC_HOST}:sub`]: props.githubSubject,
        },
      }),
    });
    siteBucket.grantReadWrite(publishRole);
    siteBucket.grantDelete(publishRole);
    distribution.grantCreateInvalidation(publishRole);

    // ワークフローに渡す値。どれも秘密ではない
    new cdk.CfnOutput(this, 'SiteBucketName', { value: siteBucket.bucketName });
    new cdk.CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new cdk.CfnOutput(this, 'PublishRoleArn', { value: publishRole.roleArn });
  }
}
