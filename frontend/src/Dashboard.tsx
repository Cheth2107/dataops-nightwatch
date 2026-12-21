import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Database,
  Download,
  FileText,
  LayoutDashboard,
  MoonStar,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Incident, Operations, Snapshot } from './operations';
import { ShiftSettingsForm } from './ShiftSettings';

const pages = [
  {
    id: 'overview',
    label: 'Overview',
    title: 'Operations overview',
    icon: LayoutDashboard,
  },
  {
    id: 'pipelines',
    label: 'Pipelines',
    title: 'Pipeline monitoring',
    icon: Database,
  },
  { id: 'agents', label: 'Agents', title: 'Agent command center', icon: Bot },
  {
    id: 'incidents',
    label: 'Incidents',
    title: 'Incident management',
    icon: AlertTriangle,
  },
  {
    id: 'recovery',
    label: 'Recovery',
    title: 'Recovery center',
    icon: RotateCcw,
  },
  {
    id: 'quality',
    label: 'Data quality',
    title: 'Data quality',
    icon: ShieldCheck,
  },
  {
    id: 'report',
    label: 'Morning report',
    title: 'Morning report',
    icon: FileText,
  },
  { id: 'settings', label: 'Settings', title: 'Settings', icon: Settings2 },
] as const;
type Page = (typeof pages)[number]['id'];
const agentNames = [
  'Monitoring',
  'Diagnostic',
  'Resolution',
  'Validation',
  'Reporting',
];
const integer = new Intl.NumberFormat();
const clock = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function wording(value: string) {
  return value.toLowerCase().replaceAll('_', ' ').replaceAll('-', ' ');
}

function timestamp(value: string) {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? clock.format(time) : '—';
}

function Pill({ value }: { value: string }) {
  const positive =
    /SUCCEEDED|RESOLVED|RECOVERED|CONFIGURED|CONNECTED|VERIFIED/.test(value);
  const adverse = /FAILED|ERROR|REJECTED|UNAVAILABLE/.test(value);
  return (
    <span
      className={`pill ${positive ? 'positive' : adverse ? 'adverse' : 'neutral'}`}
    >
      {wording(value)}
    </span>
  );
}

function Table({
  columns,
  rows,
}: {
  columns: string[];
  rows: { id: number | string; cells: ReactNode[] }[];
}) {
  if (rows.length === 0)
    return <p className="empty">No records for this view.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, cells }) => (
            <tr key={id}>
              {cells.map((cell, index) => (
                <td key={columns[index]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Metric({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: typeof Activity;
  tone: string;
}) {
  return (
    <div className="metric">
      <span className={`metric-icon ${tone}`}>
        <Icon size={19} aria-hidden="true" />
      </span>
      <div>
        <p>{label}</p>
        <strong>{integer.format(value)}</strong>
      </div>
    </div>
  );
}

function Overview({
  data,
  inspect,
}: {
  data: Operations;
  inspect: (incident: Incident) => void;
}) {
  const { report } = data;
  const loads = [
    ...new Set(
      data.pipelines
        .filter((row) => row.status === 'SUCCEEDED')
        .map((row) => row.name),
    ),
  ].map((name) => ({
    name: wording(name),
    runs: data.pipelines.filter(
      (row) => row.name === name && row.status === 'SUCCEEDED',
    ).length,
  }));
  const outcomes = [
    { name: 'Open', value: report.open, color: '#f5a953' },
    { name: 'Recovered', value: report.recovered, color: '#54dbab' },
  ];
  return (
    <>
      <div className="metrics">
        <Metric
          label="Committed pipeline runs"
          value={report.successfulPipelines}
          icon={Database}
          tone="blue"
        />
        <Metric
          label="Open incidents"
          value={report.open}
          icon={AlertTriangle}
          tone="amber"
        />
        <Metric
          label="Recovered sources"
          value={report.recovered}
          icon={CheckCircle2}
          tone="green"
        />
        <Metric
          label="Omega checkpoints"
          value={report.checkpoints}
          icon={RotateCcw}
          tone="violet"
        />
      </div>
      <div className="charts">
        <section className="panel">
          <div className="panel-heading">
            <h2>Recent pipeline loads</h2>
            <span className="caption">Committed runs</span>
          </div>
          {loads.length ? (
            <div className="chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={loads}
                  margin={{ right: 12, left: -16, top: 12 }}
                >
                  <CartesianGrid
                    stroke="#273745"
                    vertical={false}
                    strokeDasharray="3 5"
                  />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#9eb1c4', fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#9eb1c4', fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#1a2a39' }}
                    contentStyle={{
                      background: '#152435',
                      borderColor: '#354958',
                      color: '#fff',
                    }}
                  />
                  <Bar
                    dataKey="runs"
                    name="Committed runs"
                    fill="#49bff6"
                    maxBarSize={60}
                    isAnimationActive={false}
                    radius={[5, 5, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="empty">
              No completed pipeline loads have been recorded.
            </p>
          )}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <h2>Incident outcomes</h2>
          </div>
          {report.incidents.length ? (
            <>
              <div className="donut">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={outcomes}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={51}
                      outerRadius={72}
                      paddingAngle={4}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {outcomes.map((outcome) => (
                        <Cell key={outcome.name} fill={outcome.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="donut-total">
                  <strong>{report.incidents.length}</strong>
                  <span>incidents</span>
                </div>
              </div>
              <div className="legend">
                {outcomes.map((outcome) => (
                  <span key={outcome.name}>
                    <i style={{ background: outcome.color }} />
                    {outcome.name} <strong>{outcome.value}</strong>
                  </span>
                ))}
              </div>
            </>
          ) : (
            <p className="empty">No incidents have been recorded.</p>
          )}
        </section>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h2>Incidents requiring attention</h2>
        </div>
        <IncidentList
          data={data}
          incidents={report.incidents
            .filter((item) => item.status !== 'RESOLVED')
            .slice(0, 5)}
          inspect={inspect}
        />
      </section>
    </>
  );
}

function IncidentList({
  data,
  incidents,
  inspect,
}: {
  data: Operations;
  incidents: Incident[];
  inspect: (incident: Incident) => void;
}) {
  return (
    <Table
      columns={['Incident', 'Pipeline', 'Severity', 'Attempts', 'Status']}
      rows={incidents.map((incident) => ({
        id: incident.id,
        cells: [
          <button
            className="record"
            type="button"
            onClick={() => inspect(incident)}
          >
            {wording(incident.category)} <ArrowRight size={13} />
          </button>,
          wording(
            data.attempts.find(
              (entry) => entry.incidentId === incident.id && entry.code,
            )?.pipeline ?? '—',
          ),
          <Pill value={incident.severity} />,
          incident.attempts,
          <Pill value={incident.status} />,
        ],
      }))}
    />
  );
}

function IncidentView({
  data,
  selected,
  inspect,
}: {
  data: Operations;
  selected: number | null;
  inspect: (incident: Incident) => void;
}) {
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState('');
  const [pipeline, setPipeline] = useState('');
  const details = data.report.incidents.find((item) => item.id === selected);
  const pipelines = [
    ...new Set(
      data.attempts.filter((item) => item.code).map((item) => item.pipeline),
    ),
  ];
  const filtered = data.report.incidents.filter(
    (incident) =>
      (!severity || incident.severity === severity) &&
      (!pipeline ||
        data.attempts.some(
          (item) =>
            item.incidentId === incident.id && item.pipeline === pipeline,
        )) &&
      wording(
        `${incident.category} ${incident.errorCode} ${incident.run}`,
      ).includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <section className="panel">
        <div className="panel-heading filters">
          <label>
            Search incidents
            <input
              placeholder="Scenario, code, or run"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label>
            Severity
            <select
              value={severity}
              onChange={(event) => setSeverity(event.target.value)}
            >
              <option value="">All severities</option>
              <option value="ERROR">Error</option>
              <option value="WARNING">Warning</option>
            </select>
          </label>
          <label>
            Pipeline
            <select
              value={pipeline}
              onChange={(event) => setPipeline(event.target.value)}
            >
              <option value="">All pipelines</option>
              {pipelines.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        </div>
        <IncidentList data={data} incidents={filtered} inspect={inspect} />
      </section>
      {details && (
        <section className="panel" aria-label="Selected incident">
          <div className="panel-heading">
            <div>
              <p className="caption">
                Incident {details.id} · {timestamp(details.detectedAt)}
              </p>
              <h2>{wording(details.category)}</h2>
            </div>
            <Pill value={details.status} />
          </div>
          <div className="details">
            <p>
              {details.diagnosis
                ? `${details.diagnosis.rootCause} (${details.diagnosis.confidence} confidence)`
                : 'No structured diagnosis recorded.'}
            </p>
            <p className="caption">
              Run {details.run} · {wording(details.disposition)} ·{' '}
              {wording(details.outcome)}
            </p>
          </div>
          <Table
            columns={['Time', 'Pipeline', 'Error code', 'Result']}
            rows={data.attempts
              .filter((item) => item.incidentId === details.id)
              .map((item) => ({
                id: item.id,
                cells: [
                  timestamp(item.time),
                  wording(item.pipeline),
                  item.code || '—',
                  <Pill value={item.status} />,
                ],
              }))}
          />
        </section>
      )}
    </>
  );
}

function ActivityView({ data, page }: { data: Operations; page: Page }) {
  if (page === 'pipelines')
    return (
      <section className="panel">
        <Table
          columns={[
            'Batch',
            'Pipeline',
            'Input',
            'Output',
            'Result',
            'Evidence',
          ]}
          rows={data.pipelines.map((item) => ({
            id: item.id,
            cells: [
              item.batchId,
              wording(item.name),
              item.input,
              item.output,
              <Pill value={item.status} />,
              item.detail,
            ],
          }))}
        />
      </section>
    );
  if (page === 'agents')
    return (
      <>
        <div className="agent-grid">
          {agentNames.map((name) => {
            const latest = data.handoffs.find((item) => item.agent === name);
            return (
              <div className="panel agent" key={name}>
                <Bot size={18} aria-hidden="true" />
                <h2>{name}</h2>
                <p>
                  {data.report.agents.find((agent) => agent.name === name)
                    ?.decisions ?? 0}{' '}
                  decisions
                </p>
                {latest && <Pill value={latest.state} />}
              </div>
            );
          })}
        </div>
        <section className="panel">
          <div className="panel-heading">
            <h2>Recent handoffs</h2>
          </div>
          <Table
            columns={['Time', 'Agent', 'Stage', 'Next', 'Summary']}
            rows={data.handoffs.map((item) => ({
              id: item.id,
              cells: [
                timestamp(item.time),
                item.agent,
                <Pill value={item.state} />,
                item.next || '—',
                item.summary || '—',
              ],
            }))}
          />
        </section>
      </>
    );
  if (page === 'recovery')
    return (
      <section className="panel">
        <div className="panel-heading">
          <h2>Workflow checkpoints</h2>
          <span className="caption">
            {data.report.warehouseReplays} warehouse replays
          </span>
        </div>
        <Table
          columns={[
            'Time',
            'Workflow',
            'Checkpoint',
            'Step',
            'Phase',
            'Status',
          ]}
          rows={data.checkpoints.map((item) => ({
            id: item.id,
            cells: [
              timestamp(item.time),
              item.run,
              item.checkpoint,
              item.superstep,
              wording(item.phase),
              <Pill value={item.status} />,
            ],
          }))}
        />
      </section>
    );
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>Observed validation and source failures</h2>
      </div>
      <Table
        columns={[
          'Time',
          'Pipeline',
          'Attempt',
          'Error code',
          'Audit record',
          'Result',
        ]}
        rows={data.attempts.map((item) => ({
          id: item.id,
          cells: [
            timestamp(item.time),
            wording(item.pipeline),
            item.attempt,
            item.code || '—',
            item.auditAttempt ?? '—',
            <Pill value={item.status} />,
          ],
        }))}
      />
    </section>
  );
}

function ReportView({
  data,
  inspect,
}: {
  data: Operations;
  inspect: (incident: Incident) => void;
}) {
  return (
    <>
      <section className="panel report-cover">
        <FileText size={28} aria-hidden="true" />
        <h2>Good morning.</h2>
        <p>
          Review {data.report.successfulPipelines} committed pipeline runs,{' '}
          {data.report.recovered} recovered sources, and {data.report.open}{' '}
          incidents requiring attention.
        </p>
        <div className="download-actions">
          {['md', 'html', 'json'].map((format) => (
            <a className="control" href={`/api/report/${format}`} key={format}>
              <Download size={16} />
              {format === 'md' ? 'Markdown' : format.toUpperCase()}
            </a>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Pending PR approvals</h2>
        </div>
        <Table
          columns={['Pull request', 'Review', 'Last checked']}
          rows={data.report.pendingApprovals.map((item) => ({
            id: `${item.repository}#${item.number}`,
            cells: [
              item.url ? (
                <a className="record" href={item.url}>
                  {item.repository} #{item.number}
                </a>
              ) : (
                `${item.repository} #${item.number}`
              ),
              `${item.draft ? 'Draft · ' : ''}${item.decision === 'UNKNOWN' ? 'Approval unconfirmed' : wording(item.decision)}`,
              item.checkedAt ? timestamp(item.checkedAt) : '—',
            ],
          }))}
        />
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>SonarQube findings</h2>
        </div>
        {data.report.sonar.length ? (
          data.report.sonar.map(
            ({ project, branch, checkedAt, assessment }) => (
              <div
                className="details"
                key={`${project}:${branch}:${assessment.revision}:${checkedAt}`}
              >
                <p>
                  {project} / {branch} · {assessment.revision.slice(0, 12)} ·
                  gate {wording(assessment.state)} · {timestamp(checkedAt)}
                </p>
                {assessment.findings?.state === 'AVAILABLE' ? (
                  <>
                    <p>
                      {assessment.findings.total} open findings · showing{' '}
                      {assessment.findings.issues?.length ?? 0}
                    </p>
                    <Table
                      columns={['Type', 'Location', 'Finding']}
                      rows={(assessment.findings.issues ?? []).map((issue) => ({
                        id: issue.key,
                        cells: [
                          issue.type ?? issue.severity ?? '—',
                          `${issue.component}${issue.line ? `:${issue.line}` : ''}`,
                          issue.message,
                        ],
                      }))}
                    />
                  </>
                ) : (
                  <p>
                    {assessment.findings?.state === 'ANALYSIS_CHANGED'
                      ? 'Analysis changed while reading findings.'
                      : 'Findings unavailable.'}
                  </p>
                )}
              </div>
            ),
          )
        ) : (
          <p className="empty">No SonarQube evidence recorded.</p>
        )}
      </section>
      <section className="panel">
        <IncidentList
          data={data}
          incidents={data.report.incidents}
          inspect={inspect}
        />
      </section>
    </>
  );
}

export function Dashboard() {
  const [page, setPage] = useState<Page>('overview');
  const [selected, setSelected] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [pollSeconds, setPollSeconds] = useState(5);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState(false);
  const [networkError, setNetworkError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function update() {
      try {
        const response = await fetch('/api/operations', {
          signal: controller.signal,
        });
        const next = (await response.json()) as Snapshot;
        if (!['connected', 'waiting', 'unavailable'].includes(next.status))
          throw new Error('Unexpected status');
        if (!controller.signal.aborted) {
          setSnapshot(next);
          setNetworkError(false);
        }
      } catch {
        if (!controller.signal.aborted) setNetworkError(true);
      } finally {
        if (!controller.signal.aborted)
          timer = setTimeout(update, pollSeconds * 1000);
      }
    }
    void update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh, pollSeconds]);

  async function runDemo() {
    setDemoBusy(true);
    setDemoError(false);
    try {
      const response = await fetch('/api/demo', { method: 'POST' });
      if (!response.ok) throw new Error('Demo request failed');
      setRefresh((value) => value + 1);
    } catch {
      setDemoError(true);
    } finally {
      setDemoBusy(false);
    }
  }

  const data = snapshot?.status === 'connected' ? snapshot : null;
  const title = pages.find((entry) => entry.id === page)?.title;
  const inspect = (incident: Incident) => {
    setSelected(incident.id);
    setPage('incidents');
  };
  const connection = networkError
    ? 'UNAVAILABLE'
    : (snapshot?.status.toUpperCase() ?? 'CONNECTING');
  return (
    <div className="shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#overview"
          onClick={() => setPage('overview')}
        >
          <span className="mark">
            <MoonStar size={23} />
          </span>
          <span>
            NightWatch<small>DataOps console</small>
          </span>
        </a>
        <nav aria-label="Operations navigation">
          {pages.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={page === id ? 'active' : ''}
              aria-current={page === id ? 'page' : undefined}
              onClick={() => setPage(id)}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-status">
          <span className="indicator" />
          Synthetic workspace
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <span>
            <Activity size={17} aria-hidden="true" /> Local operations
          </span>
          <Pill value={connection} />
        </header>
        <main id="overview">
          <div className="intro">
            <div>
              <h1>{title}</h1>
              <p>
                {data
                  ? `Last synchronized ${timestamp(data.report.generatedAt)}`
                  : 'Listening for a local execution database'}
              </p>
            </div>
            <button
              className="control"
              type="button"
              onClick={() => setRefresh((value) => value + 1)}
            >
              <RefreshCw size={16} aria-hidden="true" />
              Refresh
            </button>
          </div>
          {networkError && (
            <p className="notice" role="status">
              The local API is unavailable. The last synchronized data is shown
              when available.
            </p>
          )}
          {demoError && (
            <p className="notice" role="status">
              The synthetic run could not start.
            </p>
          )}
          {page === 'pipelines' && snapshot?.configuration.demoWritable && (
            <div>
              <button
                className="control"
                type="button"
                disabled={demoBusy}
                onClick={() => void runDemo()}
              >
                <Activity size={16} aria-hidden="true" />
                {demoBusy ? 'Running' : 'Run synthetic cohort'}
              </button>
            </div>
          )}
          {page === 'settings' ? (
            <>
              <ShiftSettingsForm />
              <section className="panel">
                <div className="panel-heading">
                  <h2>Runtime connections</h2>
                </div>
                <div className="details filters">
                  <label>
                    Dashboard refresh
                    <select
                      value={pollSeconds}
                      onChange={(event) =>
                        setPollSeconds(Number(event.target.value))
                      }
                    >
                      <option value={5}>Every 5 seconds</option>
                      <option value={15}>Every 15 seconds</option>
                      <option value={30}>Every 30 seconds</option>
                    </select>
                  </label>
                </div>
                {snapshot ? (
                  <div className="details settings">
                    <div>
                      <span>Execution database</span>
                      <strong>{snapshot.configuration.database}</strong>
                    </div>
                    {[
                      [
                        snapshot.configuration.model ?? 'Omega model',
                        snapshot.configuration.modelConfigured,
                      ],
                      [
                        'Tirion worker',
                        snapshot.configuration.tirionConfigured,
                      ],
                      [
                        'SonarQube Cloud',
                        snapshot.configuration.sonarConfigured,
                      ],
                      ['GitHub', snapshot.configuration.githubConfigured],
                    ].map(([name, ready]) => (
                      <div key={String(name)}>
                        <span>{name}</span>
                        <Pill value={ready ? 'CONFIGURED' : 'WAITING'} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="empty">The API has not returned settings.</p>
                )}
              </section>
            </>
          ) : data ? (
            page === 'overview' ? (
              <Overview data={data} inspect={inspect} />
            ) : page === 'incidents' ? (
              <IncidentView data={data} selected={selected} inspect={inspect} />
            ) : page === 'report' ? (
              <ReportView data={data} inspect={inspect} />
            ) : (
              <ActivityView data={data} page={page} />
            )
          ) : (
            <section className="panel empty-state">
              <Database size={26} aria-hidden="true" />
              <h2>
                {snapshot?.status === 'unavailable'
                  ? 'Database unavailable'
                  : 'Waiting for execution data'}
              </h2>
              <p>
                Point the backend at a NightWatch SQLite database using
                NIGHTWATCH_DATABASE, then refresh.
              </p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
