import { Controller, Get, Inject, Param, Post, Query, Req, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import { strictRouteRateLimit } from "../../../lib/http/rate-limit.js";
import { ProtectedApi, Rtc2027Scope } from "../../../nest/api-access.decorators.js";
import { TenantId, UserId } from "../../../nest/auth/request-params.js";
import { SkipDbContext } from "../../../nest/db/db-context.interceptor.js";
import { sendFile } from "../../../nest/http/file-download.js";
import { orNotFound } from "../../../nest/http/not-found.js";
import { RateLimit } from "../../../nest/http/rate-limit.interceptor.js";
import { orUploadError } from "../../../nest/http/upload-result.js";
import { ZodValidationPipe } from "../../../nest/http/zod-validation.pipe.js";
import {
  rtc2027DocumentXmlParamsSchema,
  type Rtc2027DocumentXmlParamsDTO,
} from "./dtos/rtc-2027-document-xml.params.dto.js";
import {
  rtc2027DocumentXmlQuerySchema,
  type Rtc2027DocumentXmlQueryDTO,
} from "./dtos/rtc-2027-document-xml.query.dto.js";
import { resolveRtc2027Upload } from "./rtc-2027-conversion-upload.js";
import { Rtc2027ConversionService } from "./rtc-2027-conversion.service.js";

/** Parse + conversão de até 6 XMLs custa CPU; 10 lotes por minuto cobre o uso de um analista. */
const CONVERT_MAX_PER_MINUTE = 10;
const XML_CONTENT_TYPE = "application/xml; charset=utf-8";

/**
 * Conversão de XML de NF-e para o layout RTC 2027 (temporária, até 01/01/2027).
 *
 * | Método | Rota | Service |
 * |--------|------|---------|
 * | POST | `/rtc-2027/conversions` (multipart, 4 × `files`) | convert |
 * | GET | `/rtc-2027/conversions` | list |
 * | GET | `/rtc-2027/conversions/:id/documents/:documentId/xml` (`?version=`) | documentXml |
 */
@Controller("rtc-2027/conversions")
@ApiTags("rtc-2027")
@ProtectedApi()
@Rtc2027Scope()
export class Rtc2027ConversionController {
  constructor(
    @Inject(Rtc2027ConversionService) private readonly service: Rtc2027ConversionService,
  ) {}

  @Post()
  // Sem a transação do @ProtectedApi(): a leitura e a conversão rodam sem conexão do pool, e o
  // service abre a transação só para gravar. Guards e rate limit continuam.
  @SkipDbContext()
  @RateLimit(strictRouteRateLimit(CONVERT_MAX_PER_MINUTE, "1 minute"))
  async convert(
    @TenantId() tenantId: string,
    @UserId() userId: string,
    @Req() request: FastifyRequest,
  ) {
    const upload = orUploadError(await resolveRtc2027Upload(request));

    return this.service.convert(tenantId, userId, upload.files);
  }

  @Get()
  list(@TenantId() tenantId: string) {
    return this.service.list(tenantId);
  }

  @Get(":id/documents/:documentId/xml")
  async xml(
    @TenantId() tenantId: string,
    @Param(new ZodValidationPipe(rtc2027DocumentXmlParamsSchema))
    params: Rtc2027DocumentXmlParamsDTO,
    @Query(new ZodValidationPipe(rtc2027DocumentXmlQuerySchema)) query: Rtc2027DocumentXmlQueryDTO,
    @Res() reply: FastifyReply,
  ) {
    const doc = orNotFound(
      await this.service.documentXml(tenantId, params.id, params.documentId, query.version),
      "XML não encontrado",
    );
    const prefix = query.version === "original" ? "original" : "rtc2027";

    // Sem `prepareFiscalXmlForDownload`: o XML sai como foi gravado, sem reassinar.
    return sendFile(reply, {
      content: doc.xml,
      contentType: XML_CONTENT_TYPE,
      fileName: `${prefix}-${doc.fileName}`,
      headers: {
        "Cache-Control": "private, no-store",
        // Se o navegador renderizar o XML, nada roda (o helmet daqui tem CSP desligada).
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  }
}
