import { writeFileSync } from 'node:fs';
import { describeLogEvent, type LogEvent } from '../shared/logging/log-events.ts';

const datasource = { type: 'loki', uid: '$loki' };
const stream = '{service_name="ai-chat", deployment_environment_name=~"$environment"}';
const errors = '| severity_text="ERROR"';
const warnings = '| severity_text="WARN"';
const issues = '| severity_text=~"ERROR|WARN"';

// Loki versions that omit OTLP eventName still store the catalog message as the line.
function eventFilter(event: LogEvent) {
  const [message, source] = describeLogEvent(event);
  return `|= ${JSON.stringify(message)} | app_log_source="${source}"`;
}

const completed = eventFilter('agent.completed');
const failed = eventFilter('agent.failed');

function count(filter: string, window = '$__range', group = '') {
  const by = group ? ` by (${group})` : '';
  const keep = group || 'service_name';
  const logs = filter ? `${stream} ${filter}` : stream;
  return `sum${by} (count_over_time(${logs} | keep ${keep} [${window}]))`;
}

function query(expr: string, legendFormat = '', queryType = 'instant') {
  return { datasource, expr, legendFormat, queryType, editorMode: 'code' };
}

function panel(
  id: number, title: string, description: string, type: string,
  [x, y, w, h]: [number, number, number, number], targets: ReturnType<typeof query>[],
) {
  return {
    id, title, description, type, datasource, gridPos: { x, y, w, h },
    targets: targets.map((target, index) => ({ ...target, refId: String.fromCharCode(65 + index) })),
  };
}

const fixed = (fixedColor: string) => ({ mode: 'fixed', fixedColor });
const reduceOptions = { calcs: ['lastNotNull'], fields: '', values: false };

function stat(id: number, title: string, description: string, filter: string, highlight?: string) {
  // A quiet app can have zero errors. An absent stream must stay "No data".
  const total = count('');
  const expr = filter ? `${count(filter)} or (${total} * 0)` : total;
  const color = highlight ? { mode: 'thresholds' } : fixed('blue');
  const thresholds = highlight && {
    mode: 'absolute',
    steps: [{ color: 'green', value: null }, { color: highlight, value: 1 }],
  };
  return {
    ...panel(id, title, description, 'stat', [(id - 1) * 4, 0, 4, 4], [query(expr)]),
    fieldConfig: {
      defaults: { color, thresholds, unit: 'short', decimals: 0, noValue: 'No data' },
      overrides: [],
    },
    options: { reduceOptions, colorMode: 'background', graphMode: 'none', textMode: 'value' },
  };
}

function trend(id: number, x: number, title: string, series: [string, string, string][]) {
  const targets = series.map(([name, filter]) => query(count(filter, '5m'), name, 'range'));
  return {
    ...panel(id, title, 'Each point counts records in the preceding five minutes.',
      'timeseries', [x, 4, 12, 8], targets),
    fieldConfig: {
      defaults: {
        unit: 'short', min: 0, decimals: 0,
        custom: { fillOpacity: 10, lineWidth: 2, showPoints: 'auto', spanNulls: false },
      },
      overrides: series.map(([name, , color]) => ({
        matcher: { id: 'byName', options: name },
        properties: [{ id: 'color', value: fixed(color) }],
      })),
    },
    options: {
      legend: { displayMode: 'list', placement: 'bottom', showLegend: true },
      tooltip: { mode: 'multi', sort: 'desc' },
    },
  };
}

function breakdown(
  id: number, x: number, y: number, title: string, description: string,
  expr: string, displayName: string, color: string, unit = 'short',
) {
  return {
    ...panel(id, title, description, 'bargauge', [x, y, 12, 6], [query(expr)]),
    // Loki instant queries return one row per group. Keep the name even for a single row.
    transformations: [
      { id: 'sortBy', options: { sort: [{ field: 'Value #A', desc: true }] } },
    ],
    fieldConfig: {
      defaults: { displayName, min: 0, color: fixed(color), unit, decimals: unit === 'ms' ? undefined : 0 },
      overrides: [],
    },
    options: {
      reduceOptions: { values: true, fields: '' },
      orientation: 'horizontal', displayMode: 'basic', showUnfilled: true,
      sizing: 'manual', minVizHeight: 16, maxVizHeight: 44, namePlacement: 'left',
      text: { titleSize: 13, valueSize: 18 },
    },
  };
}

const sessionRecords = count(
  '| service_version!="" | session_id!=""', '$__range', 'service_version, session_id',
);

// Rank versions by the last log timestamp, so upgrades and rollbacks count only once.
const lastSeen = `max_over_time(${stream} | app_installation_id!="" | service_version!="" ` +
  '| label_format reported_ms="{{ __timestamp__ | unixEpochMillis }}" ' +
  '| unwrap reported_ms | __error__="" [$__range]) by (app_installation_id, service_version)';
const installsByVersion = `count by (service_version) (topk by (app_installation_id) (1, ${lastSeen}))`;

const logLines = `${stream} ${issues} | line_format ` +
  '"[{{.deployment_environment_name}}{{with .service_version}} · {{.}}{{end}}] ' +
  '{{.severity_text}} · {{.app_log_source}} · {{__line__}}' +
  '{{with .agent}} {{.}}{{end}}{{with .agentPhase}} / {{.}}{{end}}' +
  '{{with .startupStage}} / {{.}}{{end}}{{with .state}} / {{.}}{{end}}"';

export const dashboard = {
  uid: 'ai-chat-overview',
  title: 'AI Chat · Overview',
  description: 'Desktop activity, agent execution and application failures from AI Chat OTLP logs.',
  tags: ['ai-chat', 'overview'],
  schemaVersion: 39,
  editable: true,
  timezone: 'utc',
  time: { from: 'now-1h', to: 'now' },
  refresh: '1m',
  templating: {
    list: [
      { type: 'datasource', name: 'loki', label: 'Logs', query: 'loki', refresh: 1 },
      {
        type: 'custom', name: 'environment', label: 'Environment',
        query: 'production,development', includeAll: true, allValue: '.+',
        current: { text: 'All', value: '$__all' },
      },
    ],
  },
  panels: [
    stat(1, 'Log records', 'All records received in the selected range, including debug logs.', ''),
    stat(2, 'App launches', 'Electron reached app.ready. Startup can still fail later.',
      eventFilter('app.started')),
    stat(3, 'Completed runs', 'Agent executions that returned normally.', completed),
    stat(4, 'Failed runs', 'Errors owned by agent execution. Persistence and lifecycle errors are separate.',
      failed, 'red'),
    stat(5, 'Warnings', 'Warning records across all components.', warnings, 'orange'),
    stat(6, 'Errors', 'All error records, including failed runs. A single incident can cause several errors.',
      errors, 'red'),
    trend(7, 0, 'Agent runs · rolling 5 min', [
      ['Completed', completed, 'green'], ['Failed', failed, 'red'],
    ]),
    trend(8, 12, 'Application issues · rolling 5 min', [
      ['Warnings', warnings, 'orange'], ['Errors', errors, 'red'],
    ]),
    breakdown(9, 0, 12, 'Completed run duration · p95',
      '95th percentile of elapsed time per agent over the selected range. Excludes failed runs.',
      `quantile_over_time(0.95, ${stream} ${completed} | durationMs!="" | unwrap durationMs | __error__="" [$__range]) by (agent)`,
      '${__data.fields.agent}', 'blue', 'ms'),
    breakdown(10, 12, 12, 'Failed runs by agent and phase',
      'Eight most frequent combinations of agent and execution phase for failed runs.',
      `topk(8, ${count(failed, '$__range', 'agent, agentPhase')})`,
      '${__data.fields.agent} · ${__data.fields.agentPhase}', 'red'),
    breakdown(11, 0, 18, 'PowerSync state changes',
      'Recorded transitions and connection or upload failures by destination state. A client can change state multiple times.',
      count('| app_log_source="electron.sync" | state!=""', '$__range', 'state'),
      '${__data.fields.state}', 'blue'),
    breakdown(12, 12, 18, 'Errors and warnings by source',
      'Eight components with the most warning and error records, including startup, database and UI issues.',
      `topk(8, ${count(issues, '$__range', 'app_log_source')})`, '${__data.fields.app_log_source}', 'orange'),
    {
      ...panel(16, 'Reporting installations by app version',
        'Each installation counts once under its latest reported version in the selected range. Excludes logs without an installation ID.',
        'piechart', [0, 24, 12, 12], [query(installsByVersion)]),
      fieldConfig: {
        defaults: { displayName: '${__data.fields.service_version}', color: { mode: 'palette-classic' } },
        overrides: [],
      },
      options: {
        reduceOptions: { values: true, fields: '', limit: 10000 },
        pieType: 'donut',
        displayLabels: ['name', 'percent'],
        legend: { showLegend: true, displayMode: 'table', placement: 'right', values: ['value', 'percent'] },
        tooltip: { mode: 'single' },
      },
    },
    breakdown(14, 12, 24, 'Reporting sessions by app version',
      'Counts each session that sent logs during the selected range once. Relaunching the app starts a new session.',
      `count by (service_version) (${sessionRecords})`, '${__data.fields.service_version}', 'blue'),
    breakdown(15, 12, 30, 'Errors by app version',
      'Total error records by client version. A single session can report multiple errors.',
      count(`${errors} | service_version!=""`, '$__range', 'service_version'),
      '${__data.fields.service_version}', 'red'),
    {
      ...panel(13, 'Recent errors and warnings',
        'Expand a record for version, session and available diagnostics. Open in Explore to follow a session or execution.',
        'logs', [0, 36, 24, 10], [query(logLines, '', 'range')]),
      options: { showTime: true, sortOrder: 'Descending', showLabels: false, wrapLogMessage: true, enableLogDetails: true },
    },
  ],
};

if (import.meta.main) {
  writeFileSync(new URL('ai-chat-overview.json', import.meta.url), JSON.stringify(dashboard, null, 2) + '\n');
}
