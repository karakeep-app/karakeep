import type { Span, Tracer } from "@opentelemetry/api";
import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import type { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import type { TracingAttributes } from "./tracingTypes";

let tracerProvider: NodeTracerProvider | null = null;
let isInitialized = false;

/**
 * Initialize the OpenTelemetry tracing infrastructure.
 * Should be called once at application startup.
 */
export async function initTracing(serviceSuffix?: string): Promise<void> {
  if (isInitialized) {
    logger.debug("Tracing already initialized, skipping");
    return;
  }

  if (!serverConfig.tracing.enabled) {
    logger.info("Tracing is disabled");
    isInitialized = true;
    return;
  }

  const [
    { resourceFromAttributes },
    {
      BatchSpanProcessor,
      ConsoleSpanExporter,
      ParentBasedSampler,
      SimpleSpanProcessor,
      TraceIdRatioBasedSampler,
    },
    { NodeTracerProvider },
    { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION },
  ] = await Promise.all([
    import("@opentelemetry/resources"),
    import("@opentelemetry/sdk-trace-base"),
    import("@opentelemetry/sdk-trace-node"),
    import("@opentelemetry/semantic-conventions"),
  ]);

  const serviceName = serviceSuffix
    ? `${serverConfig.tracing.serviceName}-${serviceSuffix}`
    : serverConfig.tracing.serviceName;

  logger.info(`Initializing OpenTelemetry tracing for service: ${serviceName}`);

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_VERSION]: serverConfig.serverVersion ?? "unknown",
  });

  // Configure span processors
  const spanProcessors = [];

  if (serverConfig.tracing.otlpTracesEndpoint) {
    // OTLP exporter (Jaeger, Zipkin, etc.)
    const { OTLPTraceExporter } =
      await import("@opentelemetry/exporter-trace-otlp-http");
    const otlpExporter = new OTLPTraceExporter({
      url: serverConfig.tracing.otlpTracesEndpoint,
    });
    spanProcessors.push(new BatchSpanProcessor(otlpExporter));
    logger.info(
      `OTLP exporter configured: ${serverConfig.tracing.otlpTracesEndpoint}`,
    );
  } else {
    // Fallback to console exporter for development
    spanProcessors.push(new SimpleSpanProcessor(new ConsoleSpanExporter()));
    logger.info("Console span exporter configured (no OTLP endpoint set)");
  }

  tracerProvider = new NodeTracerProvider({
    resource,
    sampler: new ParentBasedSampler({
      root: new TraceIdRatioBasedSampler(serverConfig.tracing.sampleRate),
    }),
    spanProcessors,
  });

  // Register the provider globally
  tracerProvider.register();

  isInitialized = true;
  logger.info("OpenTelemetry tracing initialized successfully");
}

/**
 * Shutdown the tracing infrastructure gracefully.
 * Should be called on application shutdown.
 */
export async function shutdownTracing(): Promise<void> {
  if (tracerProvider) {
    await tracerProvider.shutdown();
    logger.info("OpenTelemetry tracing shut down");
  }
}

/**
 * Get a tracer instance for creating spans.
 * @param name - The name of the tracer (typically the module/component name)
 */
export function getTracer(name: string): Tracer {
  return trace.getTracer(name);
}

/**
 * Execute a function within a new span.
 * Automatically handles error recording and span status.
 */
export async function withSpan<T>(
  tracer: Tracer,
  spanName: string,
  options: {
    kind?: SpanKind;
    attributes?: TracingAttributes;
  },
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(
    spanName,
    {
      kind: options.kind ?? SpanKind.INTERNAL,
      attributes: options.attributes,
    },
    async (span) => {
      try {
        const result = await fn(span);
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      } catch (error) {
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : String(error),
        });
        span.recordException(
          error instanceof Error ? error : new Error(String(error)),
        );
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

/**
 * Set attributes on the current active span.
 */
export function setSpanAttributes(attributes: TracingAttributes): void {
  const span = trace.getActiveSpan();
  if (span) {
    span.setAttributes(attributes);
  }
}
