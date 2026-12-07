# Application logging

Electron owns the logging pipeline. Angular components and services use the injectable `LoggerService`, which batches records through `ElectronService` and the existing preload bridge on `logging:writeBatch`. Electron accepts batches from the registered main frame, validates each record, and attaches the UTC timestamp, app version, deployment environment, and startup session ID. The main-process `LoggerService` uses the same event catalog and record schema.

## Local files

The main process writes JSON Lines under `<Electron userData>/logs/`. Open `application.jsonl` for the current file. On Windows, Electron normally puts `userData` under `%APPDATA%\<app name>`. The active file rotates at 2 MiB and retains four numbered archives. The single writer batches and serializes appends and flushes pending writes on a normal Electron shutdown.

Each record has a severity, fixed human-readable message, event name, source, and structured attributes. When an operation fails, the logger keeps an allowlisted error type, a short diagnostic, and up to eight redacted stack positions. The event catalog in `shared/logging/log-entry.ts` defines the permitted messages and context fields. Add an event and explicitly approve any new context fields when instrumenting another component. Keep chats, prompts, responses, credentials, request bodies, user identifiers, and paths out of log calls. Agent correlation IDs are random and scoped to a single execution.

## Enable OTLP export

Local logging is enabled by default. Remote export starts disabled. The deployment owner edits `shared/environments/dev/values.json` for a source checkout or before packaging. Electron Builder copies the file to `resources/monitoring/values.json` in the installed application. For a running deployment, update that packaged resource using the deployment account and restrict write access to that account. This file lives outside the application archive so Electron can reload it. The app itself opens the file read-only.

Example developer configuration

```json
{
  "logging": true,
  "endpoint": "https://alloy.example.com:4318/v1/logs",
  "exportIntervalMs": 2000,
  "exportTimeoutMs": 3000
}
```

Give Electron the Alloy HTTP receiver base URL or the full `/v1/logs` URL. A reverse proxy prefix is supported, for example `https://alloy.example.com/otlp/v1/logs`. The endpoint accepts HTTP and HTTPS URLs without credentials, query strings, or fragments. Use HTTPS for remote deployments. Authentication headers and credential storage for the exporter are outside this configuration. Ambient OTLP header or compression variables prevent this exporter from starting so it cannot inherit another application's transport settings.

Electron checks the file at startup and about every two seconds. Publish edits as a file replacement so the application reads a complete JSON document. Setting `logging` to `false` disables remote export and permits an empty endpoint. Missing or invalid configuration falls back to local logging and records a local warning. Electron drains and stops the old exporter before installing a replacement. Logs still go to disk during the switch. The Angular Settings UI and application settings file have no monitoring controls.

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

## Troubleshooting

- Open the newest JSON Lines file and look for `logging.invalid_config`, `logging.export_init_failed`, or `logging.export_failed`. Export errors go to the local sink only and repeated failures are rate-limited.
- Verify the deployed config file, the URL path, certificate trust, and that the desktop can reach the Alloy HTTP listener. Check Alloy's receiver and exporter health, then confirm Loki accepts OTLP logs with structured metadata.
- Allow for the configured batch interval. Records lost to a full queue, a failed export, a renderer reload, or a process crash are not replayed automatically. Retry after an ambiguous network failure can produce duplicates at the receiver.
- If the local files stop updating, check disk space and permissions on the Electron `userData` logs directory. A fixed warning goes to the main process console on filesystem failure or local queue overflow.
