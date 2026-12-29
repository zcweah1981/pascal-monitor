// Fields consumed from the console catalog by the daily brief and probes.
export interface Reading {
  At: number
  State: string
  Text?: string
  Days?: number | null
  Code?: number
}

export interface Resource {
  name: string
  key: string
  host: string
  kind: string
  projects: string[]
  checks: { seconds: number }[]
  firstPending?: boolean
  latest?: Reading
  dns?: Reading
  vantages?: { State: string, Latest: Reading | null }[]
}

export interface Incident {
  ID: string
  Key: string
  Rule: string
  Phase: string
  Opened: number
  Ended: number
  Cluster: string
}

export interface Catalog {
  resources: Resource[]
  edges: { from: string, to: string, evidence: string }[]
  events: Incident[] | null
  brief?: { Opened: number, Recovered: number, Ongoing: number, Expiry: number }
}
