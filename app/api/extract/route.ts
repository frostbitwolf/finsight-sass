
import { NextRequest, NextResponse } from 'next/server';

const EXTRACTION_PROMPT = `Extract structured invoice or receipt data from this image and return ONLY valid JSON with these exact keys:
{
  "invoice_number": string | null,
  "vendor_name": string | null,
  "invoice_date": string | null,
  "due_date": string | null,
  "total_amount": number | null,
  "tax_amount": number | null,
  "currency": string | null,
  "line_items": [
    {
      "description": string,
      "quantity": number,
      "unit_price": number,
      "amount": number
    }
  ]
}
Use 3-letter currency codes like AED, INR, USD, EUR, GBP, SAR when visible. Use numbers (no currency symbols or commas) for total_amount, tax_amount, quantity, unit_price, and amount.`;

function parseJsonFromText(text: string) {
  const cleaned = text
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Gemini returned invalid JSON');
  }
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: 'GEMINI_API_KEY is not configured in .env.local' },
      { status: 500 }
    );
  }

  let body: { imageBase64?: string; mimeType?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  if (!body.imageBase64 || !body.mimeType) {
    return NextResponse.json(
      { error: 'Missing imageBase64 or mimeType' },
      { status: 400 }
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 40000);

  try {
    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: EXTRACTION_PROMPT },
              {
                inlineData: {
                  mimeType: body.mimeType,
                  data: body.imageBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      const msg = data?.error?.message || `Gemini API error (${response.status})`;
      return NextResponse.json({ error: msg }, { status: response.status });
    }

    const rawText =
      data?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text || '')
        .join('') || '';

    const extracted = parseJsonFromText(rawText);

    return NextResponse.json({
      invoice_number: extracted.invoice_number ?? null,
      vendor_name: extracted.vendor_name ?? null,
      invoice_date: extracted.invoice_date ?? null,
      due_date: extracted.due_date ?? null,
      total_amount:
        extracted.total_amount != null && !Number.isNaN(Number(extracted.total_amount))
          ? Number(extracted.total_amount)
          : null,
      tax_amount:
        extracted.tax_amount != null && !Number.isNaN(Number(extracted.tax_amount))
          ? Number(extracted.tax_amount)
          : 0,
      currency: extracted.currency ? String(extracted.currency).toUpperCase() : null,
      line_items: Array.isArray(extracted.line_items) ? extracted.line_items : [],
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return NextResponse.json(
        { error: 'Extraction timed out after 40s. Try a smaller or clearer image.' },
        { status: 504 }
      );
    }
    return NextResponse.json(
      { error: err?.message || 'Failed to extract invoice' },
      { status: 500 }
    );
  } finally {
    clearTimeout(timeout);
  }
}