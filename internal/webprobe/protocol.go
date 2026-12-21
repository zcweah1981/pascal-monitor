package webprobe

type Heartbeat struct {
	Control string
}

type Job struct {
	Lease string
	Target
}

type Batch struct {
	Jobs []Job
}

type Report struct {
	Lease  string
	Result Result
}
