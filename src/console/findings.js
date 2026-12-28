// Exact public names corroborate identity, never execution order or a runtime dependency.
export function matchEndpoints(domains, catalog, stacks = [], pending = []) {
  const index = new Map()
  for (const raw of domains) {
    const domain = raw.toLowerCase()
    index.set(domain, { domain, owners: new Set(), sources: new Set(), suggestions: new Set(), monitored: false })
  }
  for (const n of catalog.resources) {
    if (n.kind !== 'site') continue
    const row = index.get(n.name.split('/')[0].toLowerCase())
    if (!row) continue
    row.sources.add(n.host || '公开网址')
    if (n.name.toLowerCase() === row.domain && n.protocol === 'https' && n.checks?.length) row.monitored = true
    for (const title of n.projects) row.owners.add(title)
  }
  for (const a of catalog.hosted || []) {
    if (a.Issue) continue
    const owner = catalog.projects.find((p) => p.id === a.Project)
    for (const d of a.Snapshot.Domains || []) {
      const row = index.get(d.toLowerCase())
      if (!row) continue
      row.sources.add(a.Provider + ' · ' + a.Snapshot.Label)
      // Ownership of a zone says nothing about individual subdomains.
      if (owner && !['dns', 'digitalocean'].includes(a.Provider)) row.owners.add(owner.title)
    }
  }
  for (const source of pending) {
    for (const d of source.domains) index.get(d.toLowerCase())?.sources.add(source.label)
  }
  for (const p of stacks) {
    for (const d of p.sites) {
      const row = index.get(d.split('/')[0].toLowerCase())
      if (!row) continue
      row.sources.add('VPS · ' + p.host)
      row.suggestions.add(p.remembered || p.title)
    }
  }
  return [...index.values()].map((r) => ({
    ...r,
    owners: [...r.owners],
    suggestions: [...r.suggestions],
    sources: [...r.sources],
  }))
}

export function additions(catalog, pending = []) {
  const domains = (catalog.hosted || []).filter((a) => !a.Issue).flatMap((a) => a.Snapshot.Domains || [])
  const held = new Set((catalog.inactive || []).filter((n) => n.kind === 'site').map((n) => n.name))
  return matchEndpoints([...domains, ...pending.flatMap((s) => s.domains)], catalog).filter(
    (r) => !r.monitored && !held.has(r.domain),
  )
}
