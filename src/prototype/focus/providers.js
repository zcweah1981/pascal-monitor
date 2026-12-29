// Demo field names only. No live authorization or secret values.
export const providers = [
  {
    name: 'Cloudflare',
    url: 'https://developers.cloudflare.com/fundamentals/api/get-started/create-token/',
    guide:
      '在 API Tokens 创建自定义令牌，限定目标账户或区域。域名概览可查 Zone ID，账户概览可查 Account ID。',
    modes: [
      ['DNS', 'Zone ID', 'API Token', 'Zone Read、DNS Read，仅所选区域'],
      ['Pages', 'Account ID', 'API Token', 'Cloudflare Pages Read，读取项目和部署'],
      ['Workers', 'Account ID', 'API Token', 'Workers Scripts Read，读取脚本和部署'],
    ],
  },
  {
    name: 'Vercel',
    url: 'https://vercel.com/docs/accounts/access-tokens',
    guide: '在个人设置的 Tokens 中创建限时令牌并限定范围。团队的 Settings → General 中可查 Team ID。',
    modes: [
      ['个人', '', 'Access Token', '项目、部署和已绑定域名'],
      ['团队', 'Team ID', 'Access Token', '所选团队的项目、部署和域名'],
    ],
  },
  {
    name: 'Railway',
    url: 'https://docs.railway.com/integrations/api',
    guide:
      '工作空间令牌在账号 Tokens 中创建，建议用 Viewer 身份。单环境令牌在项目 Settings → Tokens 选择环境创建。项目地址中可查 Project ID。',
    modes: [
      ['工作空间', 'Project ID（可选）', 'API Token', '工作空间内的项目、环境和部署'],
      ['单环境', 'Project ID', 'Project Token', '仅令牌绑定的环境及服务'],
    ],
  },
  {
    name: 'Supabase',
    url: 'https://supabase.com/docs/reference/api/introduction',
    guide:
      '在账号 Access Tokens 创建管理令牌。项目设置中可查 Project Ref。不要使用数据库密码、anon 或 service_role 密钥。',
    modes: [
      [
        '数据服务',
        'Project Ref（可选）',
        'Personal Access Token',
        '项目与 REST、数据库服务健康，不读业务表',
      ],
    ],
  },
  {
    name: '腾讯云 DNSPod',
    url: 'https://cloud.tencent.com/document/product/598/37140',
    guide:
      '在访问管理中为专用子用户分配 DNSPod 只读权限，再通过 API 密钥管理创建子用户密钥。SecretKey 仅在创建时可见。',
    modes: [['DNS', 'SecretId', 'SecretKey', '域名列表及解析记录']],
  },
  {
    name: '阿里云 DNS',
    url: 'https://help.aliyun.com/zh/dns/identity-management-dns',
    guide:
      '在 RAM 为专用用户启用 API 访问，授予云解析 DNS 查询权限，再创建 AccessKey。不要使用主账号密钥。',
    modes: [['DNS', 'AccessKey ID', 'AccessKey Secret', 'DescribeDomains、DescribeDomainRecords']],
  },
  {
    name: '华为云 DNS',
    url: 'https://support.huaweicloud.com/intl/zh-cn/api-dns/dns_api_30003.html',
    guide:
      '为只读 IAM 用户分配 DNS 查询权限，在我的凭证 → 访问密钥中创建该用户的 AK/SK。此示例展示长期密钥模式。',
    modes: [['DNS', 'Access Key ID (AK)', 'Secret Access Key (SK)', '公网区域与记录集']],
  },
  {
    name: 'AWS Route 53',
    url: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_common-scenarios_third-party.html',
    guide:
      '采用跨账户角色。由部署方提供可信主体与 External ID，在 IAM 创建受限角色并复制 ARN。演示主体和编号不可用于真实信任策略。',
    modes: [
      [
        'DNS',
        'Role ARN|External ID',
        '',
        'ListHostedZones、ListResourceRecordSets，需服务端具备 AssumeRole 权限',
      ],
    ],
  },
  {
    name: 'Google Cloud DNS',
    url: 'https://docs.cloud.google.com/dns/docs/access-control',
    guide:
      '从项目选择器复制 Project ID，启用 Cloud DNS API，给运行端绑定的服务账号授予 DNS Reader。此方式要求服务端已配置默认凭据，无需上传私钥。',
    modes: [['DNS', 'Project ID|服务账号邮箱', '', 'DNS Reader · 区域与资源记录集']],
  },
  {
    name: 'Azure DNS',
    url: 'https://learn.microsoft.com/en-us/azure/azure-resource-manager/resource-group-create-service-principal-portal',
    guide:
      '在 Entra 应用注册概览查租户和应用 ID，在证书和密码中新建客户端密码并取其值。将应用的 Reader 范围限制为目标 DNS 资源组，从订阅概览取得订阅 ID。',
    modes: [
      [
        'DNS',
        'Tenant ID|Client ID|Subscription ID|资源组',
        'Client Secret',
        '指定资源组的 DNS 区域和记录',
      ],
    ],
  },
  {
    name: 'DigitalOcean DNS',
    url: 'https://docs.digitalocean.com/reference/api/create-personal-access-token/',
    guide:
      '在 API → Tokens 创建个人令牌，仅授予域名读取权限。Networking → Domains 中可查托管区域域名。',
    modes: [['DNS', '托管区域域名', 'Personal Access Token', 'domain:read · 域名和解析记录']],
  },
]
export function vendorName(provider, mode) {
  return provider.name === 'Cloudflare' ? 'Cloudflare ' + mode : provider.name
}
export function belongs(provider, c) {
  return provider.modes.some(([mode]) => vendorName(provider, mode) === c.vendor)
}
