package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type report struct {
	Version int               `json:"version"`
	Metrics agent.Metrics     `json:"metrics"`
	Preview discovery.Preview `json:"preview"`
	Issues  []string          `json:"issues,omitempty"`
}

func discoveryFlags(flags *flag.FlagSet, cfg *agent.Config) {
	flags.StringVar(&cfg.Socket, "docker-socket", "", "允许读取容器列表的本地 Unix 套接字绝对路径")
	flags.IntVar(&cfg.DockerListFD, "docker-list-fd", 0, "继承的容器列表只读文件描述符，与套接字互斥")
	flags.IntVar(&cfg.ConfigFD, "config-fd", 0, "继承的代理配置只读文件描述符，与配置路径互斥")
	flags.StringVar(&cfg.Format, "format", "", "代理格式 caddy 或 nginx")
	flags.StringVar(&cfg.File, "config", "", "获准读取的单个代理配置文件绝对路径")
	flags.StringVar(&cfg.Proxy, "proxy", "", "代理容器名称")
	flags.StringVar(&cfg.Network, "network", "", "指定网络使用 v1，Caddy 省略时按共享网络生成 v2")
}

func run(args []string, out, diag io.Writer, sample func() (agent.Metrics, []string)) int {
	var cfg agent.Config
	flags := flag.NewFlagSet("pascal-agent", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&cfg.Host, "host", "", "稳定的测试主机标识（必填）")
	discoveryFlags(flags, &cfg)
	snapshot := flags.Bool("snapshot", false, "仅输出发现快照，跳过性能采样")
	err := flags.Parse(args)
	if err != nil || flags.NArg() != 0 || !cfg.Valid() {
		flags.SetOutput(diag)
		flags.PrintDefaults()
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 1
	}
	var metrics agent.Metrics
	var missing []string
	if !*snapshot {
		metrics, missing = sample()
	}
	s, issues := agent.Discover(cfg)
	issues = append(issues, missing...)
	var result any = s
	if !*snapshot {
		preview, err := discovery.Classify(s)
		if err != nil {
			fmt.Fprintln(diag, "发现快照无效")
			return 1
		}
		result = report{1, metrics, preview, issues}
	}
	if json.NewEncoder(out).Encode(result) != nil {
		fmt.Fprintln(diag, "无法写入结果")
		return 1
	}
	if len(issues) > 0 {
		for _, issue := range issues {
			fmt.Fprintln(diag, issue)
		}
		return 2
	}
	return 0
}
