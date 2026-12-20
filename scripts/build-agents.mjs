import { execFileSync } from 'node:child_process'

for (const arch of ['amd64', 'arm64']) {
  const output = 'internal/intake/web/pascal-agent-linux-' + arch
  execFileSync(
    'go',
    ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', output, './cmd/pascal-agent'],
    {
      env: { ...process.env, GOOS: 'linux', GOARCH: arch, CGO_ENABLED: '0' },
      stdio: 'inherit',
    },
  )
}
