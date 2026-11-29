/* eslint-disable @typescript-eslint/no-explicit-any */

import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../lib/prisma";
import { EmbeddingService } from "./embedding.service";
import { IndexingService } from "./indexing.service";
import { LLMService } from "./llm.service";
import { SITE_KNOWLEDGE_CONTEXT } from "./site-knowledge";

const doctorSearchTerms =
    /\b(?:doctor|physician|specialist|cardi(?:ology|ologist)|neuro(?:logy|logist)|dermat(?:ology|ologist)|pediatr(?:ic|ics|ian)|orthop(?:a?edic)s?|gyn(?:ecology|ecologist)|psychiatr(?:y|ist)|dentist|surgeon|urologist|oncologist|ophthalmologist|endocrinologist|gastroenterologist|pulmonologist|nephrologist|rheumatologist|obstetrician)\b/i;
const doctorSearchIntent =
    /\b(?:find|search|recommend|suggest|show|list|available|availability|book|schedule|appointment|need|looking|want|have|any)\b|\b(?:is|are)\s+there\b|\bdo\s+you\s+have\b/i;
const doctorSearchLocation =
    /\b(?:in|near|around)\s+(?!the\b|my\b|your\b|this\b|that\b|simple\b|general\b|medical\b|health\b|body\b|brain\b|heart\b|medicine\b)[a-z][a-z-]+(?:\s+[a-z][a-z-]+)?\s*[?.!]*$/i;

const toVectorLiteral = (vector: number[]) => `[${vector.join(",")}]`;

type EmbeddedDoctorRow = {
    sourceId: string;
    sourceLabel: string | null;
    content: string;
    metadata: Record<string, unknown> | null;
    similarity: number;
};

export class RAGService {
    private llmService: LLMService;
    private indexingService: IndexingService;
    private embeddingService: EmbeddingService;

    constructor() {
        this.indexingService = new IndexingService();
        this.embeddingService = new EmbeddingService();
        this.llmService = new LLMService();
    }

    async ingestDoctorsData() {
        return this.indexingService.indexDoctorsData();
    }

    private async searchDoctorEmbeddings(query: string, limit: number = 5): Promise<EmbeddedDoctorRow[]> {
        const safeLimit = Math.max(1, Math.min(limit, 10));
        const queryEmbedding = await this.embeddingService.generateEmbedding(query);
        const vectorLiteral = toVectorLiteral(queryEmbedding);

        const rows = await prisma.$queryRaw<EmbeddedDoctorRow[]>(Prisma.sql`
            SELECT
                "sourceId",
                "sourceLabel",
                "content",
                "metadata",
                1 - ("embedding" <=> CAST(${vectorLiteral} AS vector)) AS "similarity"
            FROM "document_embeddings"
            WHERE "isDeleted" = false
              AND "sourceType" = 'DOCTOR'
            ORDER BY "embedding" <=> CAST(${vectorLiteral} AS vector) ASC
            LIMIT ${safeLimit};
        `);

        return rows;
    }

    async generateAnswer(
        query: string,
        limit: number = 5,
    ) {
        try {
            const isDoctorSearch = doctorSearchTerms.test(query) && (
                doctorSearchIntent.test(query) || doctorSearchLocation.test(query)
            );

            if (isDoctorSearch) {
                const matchedDoctors = await this.searchDoctorEmbeddings(query, limit);

                if (matchedDoctors.length > 0) {
                    const doctorContext = matchedDoctors
                        .map((doc, idx) => `Doctor Match #${idx + 1}:\n${doc.content}`)
                        .join("\n\n");

                    const answer = await this.llmService.generateResponse(
                        query,
                        [SITE_KNOWLEDGE_CONTEXT, `LIVE HEALORA DOCTOR DIRECTORY RESULTS:\n${doctorContext}`],
                    );

                    return {
                        answer,
                        sources: matchedDoctors.map((doc) => ({
                            sourceId: doc.sourceId,
                            sourceLabel: doc.sourceLabel,
                            similarity: Number(doc.similarity),
                            metadata: doc.metadata,
                        })),
                        contextUsed: true,
                    };
                }

                const noMatchContext = `LIVE HEALORA DOCTOR DIRECTORY RESULT: The directory was searched for "${query}" and no active matching doctor records were found. Do not say that you lack access to the directory. State that no matching active doctors are currently listed, then answer any general part of the question without inventing Healora doctors.`;

                const answer = await this.llmService.generateResponse(
                    query,
                    [SITE_KNOWLEDGE_CONTEXT, noMatchContext],
                );

                return {
                    answer,
                    sources: [],
                    contextUsed: false,
                };
            }

            const answer = await this.llmService.generateResponse(
                query,
                [SITE_KNOWLEDGE_CONTEXT],
            );

            return {
                answer,
                sources: [],
                contextUsed: true,
            };
        } catch (error) {
            console.error("Failed to generate assistant answer:", error);
            throw error;
        }
    }

    async getStats() {
        try {
            const totalDocuments = await prisma.$queryRaw(Prisma.sql`
        SELECT COUNT(*) as count FROM "document_embeddings" WHERE "isDeleted" = false;
        `);

            const sourceTypeCounts = await prisma.$queryRaw(Prisma.sql`
        SELECT "sourceType", COUNT(*) as count FROM "document_embeddings" WHERE "isDeleted" = false GROUP BY "sourceType"
        `);

            return {
                totalActiveDocuments: Number((totalDocuments as any)[0]?.count ?? 0),
                sourceTypeBreakdown: (sourceTypeCounts as any).reduce(
                    (acc: any, curr: any) => {
                        acc[curr.sourceType] = Number(curr.count);
                        return acc;
                    },
                    {},
                ),
                timestamp: new Date(),
            };
        } catch (error) {
            console.log(error);
            throw error;
        }
    }
}
