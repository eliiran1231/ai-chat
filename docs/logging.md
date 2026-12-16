# Application logging

Electron owns the logging pipeline. Angular components and services use the injectable `LoggerService`, which batches records through `ElectronService` and the existing preload bridge on `logging:writeBatch`. Electron accepts batches from the registered main frame, validates each record, and attaches the UTC timestamp, app version, deployment environment, and startup session ID. The main-process `LoggerService` uses the same event catalog and record schema.

## Local files

The main process writes JSON Lines under `<Electron userData>/logs/`. Open `application.jsonl` for the current file. On Windows, Electron normally puts `userData` under `%APPDATA%\<app name>`. The active file rotates at 2 MiB and retains four numbered archives. The writer serializes appends and flushes pending writes on a normal Electron shutdown. On filesystem failure it keeps the queued records in order for one retry after 100 ms. After a second failure it drops the affected records and emits a rate-limited warning. If an append writes some bytes before reporting failure, a retry can leave a partial line or duplicate records. When the 1,024-record queue fills, the writer drops incoming records and reports queue overflow separately.

Call the logger with an event ID such as `logger.debug('agent.started', context)`. Electron gets the human-readable message and source from the event catalog in `shared/logging/log-entry.ts`. The catalog also defines the supported context fields. When an operation fails, the logger keeps an allowlisted error type, a short diagnostic, and up to eight redacted stack positions. Keep chats, prompts, responses, credentials, request bodies, user identifiers, and paths out of log calls. Agent correlation IDs are random and scoped to a single execution.

## Failure ownership

Record one error per failure at the boundary that owns the operation. Inner methods propagate failures. Callers handle the outcome and reserve their own error records for independent failures, such as a failed cleanup.

- `Agent.requestResponse()` owns `agent.failed`. Agent implementations can set `phase` on their per-response `AgentExecutionContext`. The record includes that phase, elapsed time, and the correlation ID. `Agent.initialize()` and `Agent.destroy()` own their hook failures. `Supporter` coordinates those calls and propagates their results.
- Each IPC handler explicitly selects a failure event or passes `null` when the called operation owns reporting. The attachment service owns save failures and any independent cleanup failures. Settings update and reset handlers own rejected settings writes. Angular presents command failures and logs independent local failures.
- Electron records failed message writes and returns a failure result. Angular distinguishes that result from exceptions while trying to send. The agent records delivery failures that fall to its response boundary, including a send refused without a write failure.
- `DbService` reports failed sync connections and permanently blocked uploads. The PowerSync connector propagates retryable failures to the SDK, and sync state transitions describe retryable degradation.
- The main-process startup boundary records `app.startup_failed` with the failing stage and original error. Angular's global error handler records genuinely unhandled errors and retains Angular's console diagnostic. Detached flow callbacks own local context-save and agent-switch failures. Electron and the lifecycle hooks retain ownership of their respective failures.
- Use debug for retry attempts when the detail is useful and warning for degraded operation or fallback. Use error when the operation ultimately fails. Expected cancellations can remain silent.

## Enable OTLP export

Local logging is enabled by default. Remote export starts disabled. Electron imports `shared/environments/dev/values.json` at startup. Edit the file before launching from a source checkout or before building a new installer. Electron Builder includes it in the application archive.

Example developer configuration

```json
{
  "logging": {
    "enabled": true,
    "endpoint": "https://alloy.example.com:4318/v1/logs",
    "exportIntervalMs": 2000,
    "exportTimeoutMs": 3000
  }
}
```

Give Electron the Alloy HTTP receiver base URL or the full `/v1/logs` URL. A reverse proxy prefix is supported, for example `https://alloy.example.com/otlp/v1/logs`. The endpoint accepts HTTP and HTTPS URLs without credentials, query strings, or fragments. Use HTTPS for remote deployments. Authentication headers and credential storage for the exporter are outside this configuration. Ambient OTLP header or compression variables prevent this exporter from starting so it cannot inherit another application's transport settings.

Setting `logging.enabled` to `false` disables remote export and permits an empty endpoint. If the exporter fails to initialize, Electron continues writing locally and records a warning. Electron flushes and shuts down the exporter during a normal quit.

The OpenTelemetry Logs SDK sends protobuf over OTLP/HTTP. Export batches hold up to 128 records with up to 256 waiting in memory. `exportIntervalMs` accepts 100–60,000 milliseconds. `exportTimeoutMs` accepts 100–5,000 milliseconds and bounds normal request and retry work. The SDK retries transient failures with backoff. Each record carries standard severity numbers and resource attributes for the service, version, deployment environment, Electron runtime, OS, and session. Treat the session identifier and per-execution correlation ID as metadata in the log backend.

## Example Alloy receiver and Loki route

This example listens on loopback and forwards to a Loki instance with native OTLP ingestion and structured metadata enabled. Update the addresses for your deployment. For a remote client, expose the Alloy receiver through a TLS reverse proxy or configure the receiver's listener and TLS for your network. Configure the desktop endpoint to point at that receiver. Grafana queries the log backend.

```alloy
otelcol.receiver.otlp "ai_chat" {
  http {
    endpoint = "127.0.0.1:4318"
  }

  output {
    logs = [otelcol.processor.batch.ai_chat.input]
  }
}

otelcol.processor.batch "ai_chat" {
  output {
    logs = [otelcol.exporter.otlphttp.loki.input]
  }
}

otelcol.exporter.otlphttp "loki" {
  client {
    endpoint = "http://127.0.0.1:3100/otlp"
  }
}
```

See the [Alloy OTLP receiver reference](https://grafana.com/docs/alloy/latest/reference/components/otelcol/otelcol.receiver.otlp/) and [Loki OTLP ingestion guide](https://grafana.com/docs/loki/latest/send-data/otel/).

## Grafana overview

1. Enable OTLP export and route logs to Loki as described above. Keep debug records for completed agent runs and duration measurements.
2. Add Loki as a Grafana data source. In **Dashboards → New → Import dashboard**, upload [ai-chat-overview.json](../grafana/loki/ai-chat-overview.json) and click **Import**.
3. Open **AI Chat · Overview**, choose the Loki source under **Logs** and select an environment. **All** combines packaged builds (`production`) and source runs (`development`).

The dashboard opens on the last hour in UTC. The top row counts records over the selected range. A nonzero warning count turns orange. Failed runs and errors turn red on the first occurrence. An empty stream leaves the stats without data. Look at **Log records** before interpreting a zero, since an idle client and a broken exporter can both stop producing records.

The trends count events in rolling five-minute windows. The breakdowns use the selected range. Completed run duration measures the 95th percentile of successful agent executions. Failed runs count `agent.failed` only. Check **Errors and warnings by source** for other failures, including message writes and agent initialization. PowerSync counts state changes and failure records with a destination state. Expand a recent log for context or open the panel in Explore to filter by `session_id` or `correlationId`.

**Reporting installations by app version** shows the count and percentage of reporting installations on each version. The chart uses the most recent log timestamp for each installation in the selected environment and time range, including after an upgrade or rollback. For a release rollout, select **production** and a range long enough to include occasional users. Clients that send no logs and older builds without an installation ID are excluded.

When remote logging is enabled, Electron creates a random UUID in `<Electron userData>/telemetry-installation-id`. The OTLP resource attribute `app.installation.id` links sessions across launches and upgrades. Keep `app_installation_id` in Loki structured metadata. Each user data directory represents one installation. Clearing it resets the ID and copying it can merge installations. The ID contains no account or hardware information. If the file is invalid or unavailable, export continues without the ID. To reset it, quit the app and delete the file.

**Reporting sessions by app version** counts distinct `session_id` values per `service_version` among logs received in the selected range. Each app launch creates a new session, so one device can contribute several sessions. **Errors by app version** counts individual error records. Recent warnings and errors also show the version beside the environment.

The queries expect native Loki OTLP ingestion with `service_name` and `deployment_environment_name` indexed. To check the stream in Explore, run `{service_name="ai-chat", deployment_environment_name=~".+"}` and inspect a record for `severity_text` and `app_log_source`. Keep high-cardinality fields such as session IDs in structured metadata.

Edit [overview.ts](../grafana/loki/overview.ts) and run `node grafana/loki/overview.ts` with Node 24 from the repository root to regenerate the JSON. Commit both files. The generator reads the log catalog because some Loki versions discard the OTLP event name. Changing a catalog message can affect matches for older logs. The Electron test suite checks the generated file against the current catalog.

## Troubleshooting

- Open the newest JSON Lines file and look for `logging.export_init_failed` or `logging.export_failed`. Export errors go to the local sink only and repeated failures are rate-limited.
- Verify the deployed config file, the URL path, certificate trust, and that the desktop can reach the Alloy HTTP listener. Check Alloy's receiver and exporter health, then confirm Loki accepts OTLP logs with structured metadata.
- Allow for the configured batch interval. Records lost to a full queue, a failed export, a renderer reload, or a process crash are not replayed automatically. Retry after an ambiguous network failure can produce duplicates at the receiver.
- If the local files stop updating, check disk space and permissions on the Electron `userData` logs directory. A fixed warning goes to the main process console on filesystem failure or local queue overflow.
