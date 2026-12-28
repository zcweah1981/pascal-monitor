import React from 'react'
import { ArrowRight } from '@phosphor-icons/react'
import { useStudio, Line, Modal, Status } from './UI'
import { impact, check, active, isIssue, levels, describe } from './model'

export function Impact({ nodes, edges, chosen, frame, close, selectNode, env }) {
  const { s, go, edit, change, r } = useStudio()
  const byId = (id) => nodes.find((n) => n.id === id)
  const paths = impact(nodes, edges, chosen.id)
  const direct = paths.filter((p) => p.length === 2)
  const entry = nodes.find((n) => n.type === '网站')
  const issue = isIssue(chosen)
  const event = s.events.find((e) => e.node === chosen.id && !e.ended)
  const valid = chosen.state !== 'denied'
  return (
    <Modal title="影响分析" close={close}>
      <section className="bridgeDetail">
        <Line
          title={chosen.name + ' · ' + env + '环境'}
          sub={
            (frame ? '故障快照 · ' + frame.at : chosen.provider || chosen.source || 'Agent') +
            ' · ' +
            (chosen.state === 'ok' ? chosen.detail : describe(chosen)[0])
          }
        >
          <Status value={chosen.state} />
        </Line>
        {entry && entry !== chosen && (
          <Line title="独立公网检查" sub={entry.name}>
            {entry.state === 'ok' ? entry.detail : levels[entry.state]}
          </Line>
        )}
        {!valid ? (
          <p>授权已失效。现有关系保留，恢复授权前无法判断实际影响。</p>
        ) : (
          <>
            <h3>
              {issue ? '可能受影响' : '如果此节点异常'} · {paths.length} 个使用方
            </h3>
            <p>
              {direct.length} 个直接依赖，{paths.length - direct.length}{' '}
              个间接依赖。按已确认的调用与承载关系推算，不改变其他节点的实测状态。
            </p>
            {paths
              .filter((path) => !paths.some((p) => p[1] === path[0]))
              .map((path) => (
                <div className="pathLine" key={path[0]}>
                  {path.map((id, i) => (
                    <React.Fragment key={id}>
                      {i > 0 && <ArrowRight />}
                      <button
                        data-state={byId(id).state}
                        onClick={() => {
                          close()
                          selectNode(id)
                        }}
                      >
                        {byId(id).name} · {levels[byId(id).state]}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              ))}
            {!paths.length && <p>没有可追溯的上游使用方。域名绑定和未确认的建议不参与影响推算。</p>}
            {chosen.type === '托管应用' && <p>发布失败时旧版本可能仍在提供服务，请结合独立访问结果判断。</p>}
            {chosen.provider === 'Supabase' && <p>管理 API 只反映平台服务健康，应用读写结果还需单独核对。</p>}
          </>
        )}
        {!frame && (
          <div className="actions end">
            {event && (
              <button className="link" onClick={() => go('events', event.id, { mode: 'project', focus: r.id, env })}>
                查看事件
              </button>
            )}
            {!valid && edit && (
              <button className="outline" onClick={() => go('install', r.id, { mode: 'links', env })}>
                管理授权
              </button>
            )}
            {valid && edit && active(chosen) && (issue || chosen.state === 'ok') && (
              <button
                className="primary"
                onClick={() =>
                  change(issue ? '模拟恢复成功' : '已模拟故障', (d) =>
                    check(
                      d,
                      d.nodes.find((n) => n.id === chosen.id),
                      issue,
                    ),
                  )
                }
              >
                {issue ? '模拟恢复' : '模拟故障'}
              </button>
            )}
          </div>
        )}
      </section>
    </Modal>
  )
}
