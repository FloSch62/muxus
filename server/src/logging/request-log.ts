import { LogController, type FastifyReply, type FastifyRequest } from 'fastify';

/**
 * Fastify's log lines, with the two it writes for every request only where
 * somebody reads them. A request the server failed at gets one that says which it was.
 */
export class RequestLog extends LogController {
  constructor(private readonly everyRequest: boolean) {
    super();
  }

  override incomingRequest(request: FastifyRequest, reply: FastifyReply): void {
    if (this.wanted(request)) super.incomingRequest(request, reply);
  }

  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    if (error || this.wanted(request)) super.requestCompleted(error, request, reply);
    else if (reply.statusCode >= 500) {
      reply.log.info({ req: request, res: reply, responseTime: reply.elapsedTime }, 'request completed');
    }
  }

  private wanted({ log }: FastifyRequest): boolean {
    return this.everyRequest || log.level === 'debug' || log.level === 'trace';
  }
}
