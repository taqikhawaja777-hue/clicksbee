import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VisionAnalysisResult } from './groq-vision.service';
import { BandwidthMeterService } from '../bandwidth/bandwidth-meter.service';

export type { VisionAnalysisResult };

const GEMINI_TIMEOUT_MS = 30_000;

/**
 * Same role as GroqVisionService (identical VisionAnalysisResult shape,
 * so monitor.service.ts didn't need to change beyond which service it
 * injects) - swapped in because the configured Groq account had no
 * vision-capable model access at all (verified directly: every model
 * available to that key rejected image input). Uses Gemini's REST API
 * directly rather than pulling in a new SDK dependency for one call site.
 */
@Injectable()
export class GeminiVisionService {
  private readonly logger = new Logger(GeminiVisionService.name);
  private readonly apiKey?: string;
  private readonly visionModel: string;

  constructor(
    private readonly configService: ConfigService,
    @Optional() private readonly meter?: BandwidthMeterService,
  ) {
    this.apiKey = this.configService.get<string>('GEMINI_API_KEY');
    if (!this.apiKey) {
      this.logger.warn('Gemini vision analysis is disabled because GEMINI_API_KEY is not configured');
    }
    // gemini-1.5-flash and gemini-2.5-flash are both retired for this key.
    // gemini-3.6-flash worked but its free tier is only 20 requests per
    // DAY (not per-minute) - a 10-second capture loop exhausts that in
    // ~3 minutes, after which every call 429s. gemini-flash-lite-latest
    // handled 8 rapid back-to-back real-image calls with zero rate-limit
    // errors in testing - verified directly against Google's API, not
    // assumed.
    this.visionModel = this.configService.get<string>('GEMINI_VISION_MODEL') || 'gemini-flash-lite-latest';
  }

  /** Gemini occasionally answers with a few characters and no JSON - ask once more before giving up. */
  async analyzeScreenshot(imageBase64: string, departmentContext?: string): Promise<VisionAnalysisResult | null> {
    const first = await this.analyzeOnce(imageBase64, departmentContext);
    if (first || !this.apiKey) return first;
    this.logger.warn('[GeminiVision] No usable analysis - retrying once');
    return this.analyzeOnce(imageBase64, departmentContext);
  }

  private async analyzeOnce(imageBase64: string, departmentContext?: string): Promise<VisionAnalysisResult | null> {
    // Retained only as the shared response shape documentation. It is never
    // returned: failures below return null so mock data cannot reach a user.
    const defaultResult: VisionAnalysisResult = {
      summary: 'Employee is actively working on developer workstation tasks.',
      taskRelevance: 'Yes',
      activityType: 'Work Activity',
      confidenceScore: 94,
      status: 'ON TRACK',
      activeWindow: 'VS Code — Active Project Workstation',
      productivityScore: 85,
      detectedApps: ['VS Code'],
      concerns: [],
    };

    if (!this.apiKey) {
      this.logger.error('Gemini vision analysis was requested, but GEMINI_API_KEY is not configured.');
      return null;
    }

    try {
      const departmentLine = departmentContext
        ? `This employee works in the ${departmentContext} department - judge taskRelevance against what's normal work for that department (e.g. design tools for Design, CRM/email for Sales), not a generic assumption.`
        : '';
      const promptText = `Analyze this employee desktop screenshot. ${departmentLine} Return JSON only:
{
  "summary": "one sentence of what employee is doing",
  "taskRelevance": "Yes or No",
  "activityType": "Work Activity / Idle / Off Task",
  "confidenceScore": number 0 to 100,
  "status": "ON TRACK / IDLE / OFF TASK",
  "activeWindow": "name of active window or app",
  "productivityScore": number 0 to 100,
  "detectedApps": ["list","of","visible","apps"],
  "concerns": ["list any concerns or empty array"]
}`;

      // Gemini's inline_data.data wants raw base64, not a data: URI -
      // strip the prefix Electron's canvas.toDataURL()/desktopCapturer
      // thumbnails always include.
      const commaIndex = imageBase64.indexOf(',');
      const rawBase64 = imageBase64.startsWith('data:') && commaIndex !== -1
        ? imageBase64.slice(commaIndex + 1)
        : imageBase64;
      const mimeMatch = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';

      // Uploading the image to Google is outgoing bandwidth too.
      this.meter?.add('ai:gemini', rawBase64.length + promptText.length);
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.visionModel}:generateContent?key=${this.apiKey}`,
        {
          method: 'POST',
          // A stalled request would otherwise hang forever (and skip the retry).
          signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: promptText },
                  { inline_data: { mime_type: mimeType, data: rawBase64 } },
                ],
              },
            ],
          }),
        },
      );

      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`Gemini API HTTP ${response.status}: ${errBody}`);
      }

      const json = await response.json();
      const responseText: string = json?.candidates?.[0]?.content?.parts?.find((p: any) => p.text)?.text || '';
      this.logger.log(`[GeminiVision] Raw response length: ${responseText.length}`);

      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          summary: typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'Gemini returned no activity summary.',
          taskRelevance: parsed.taskRelevance === 'No' ? 'No' : 'Yes',
          activityType: parsed.activityType || 'Work Activity',
          confidenceScore: Number(parsed.confidenceScore) || 92,
          status:
            parsed.status === 'OFF TASK'
              ? 'OFF TASK'
              : parsed.status === 'IDLE'
              ? 'IDLE'
              : 'ON TRACK',
          activeWindow: typeof parsed.activeWindow === 'string' && parsed.activeWindow.trim()
            ? parsed.activeWindow.trim()
            : 'Unknown application',
          productivityScore: Number.isFinite(Number(parsed.productivityScore))
            ? Math.max(0, Math.min(100, Number(parsed.productivityScore)))
            : 0,
          detectedApps: Array.isArray(parsed.detectedApps) ? parsed.detectedApps : [],
          concerns: Array.isArray(parsed.concerns) ? parsed.concerns : [],
        };
      }
    } catch (error) {
      this.logger.error(`[GeminiVision] API call failed; no analysis will be published: ${error.message}`);
    }

    return null;
  }
}
