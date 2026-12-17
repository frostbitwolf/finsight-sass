"use client";

import React, { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const CURRENCIES = ["AED", "INR", "USD", "EUR", "GBP", "SAR"] as const;
type CurrencyCode = (typeof CURRENCIES)[number];

interface InvoiceRecord {
  id: string;
  file_name: string;
  currency: CurrencyCode;
  amount?: number | null;
  created_at?: string;
}

async function resizeImageToMax1200(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;

  const imageBitmap = await createImageBitmap(file);
  const maxDim = 1200;
  const { width, height } = imageBitmap;

  if (width <= maxDim && height <= maxDim) {
    imageBitmap.close();
    return file;
  }

  const scale = Math.min(maxDim / width, maxDim / height);
  const targetWidth = Math.round(width * scale);
  const targetHeight = Math.round(height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    imageBitmap.close();
    return file;
  }

  ctx.drawImage(imageBitmap, 0, 0, targetWidth, targetHeight);
  imageBitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, file.type || "image/jpeg", 0.85)
  );

  if (!blob) return file;
  return new File([blob], file.name, { type: blob.type || file.type });
}

export default function FinSightPage() {
  const [user, setUser] = useState<{ id: string; email?: string } | null>(null);
  const [baseCurrency, setBaseCurrency] = useState<CurrencyCode>("AED");
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRecord | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [preview, setPreview] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadSessionAndInvoices() {
      const { data: authData } = await supabase.auth.getUser();
      if (!active) return;

      const currentUser = authData.user
        ? { id: authData.user.id, email: authData.user.email }
        : null;
      setUser(currentUser);

      if (currentUser) {
        const { data, error: dbError } = await supabase
          .from("invoices")
          .select("*")
          .order("created_at", { ascending: false });

        if (!active) return;
        if (dbError) {
          setError(dbError.message);
        } else if (data) {
          setInvoices(data as InvoiceRecord[]);
        }
      }
    }

    loadSessionAndInvoices();
    return () => {
      active = false;
    };
  }, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setSuccess(null);

    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile(file);
    setFileName(file.name);

    if (file.type.startsWith("image/")) {
      const objectUrl = URL.createObjectURL(file);
      setPreview(objectUrl);
    } else {
      setPreview(null);
    }
  }

  async function handleProcessInvoice(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!selectedFile) {
      setError("Please select an invoice file first.");
      return;
    }

    setLoading(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45_000);

    try {
      const preparedFile = await resizeImageToMax1200(selectedFile);
      const formData = new FormData();
      formData.append("file", preparedFile);
      formData.append("currency", baseCurrency);
      if (user?.id) {
        formData.append("userId", user.id);
      }

      const response = await fetch("/api/analyze", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to analyze invoice.");
      }

      const created: InvoiceRecord = payload.invoice ?? {
        id: crypto.randomUUID(),
        file_name: preparedFile.name,
        currency: baseCurrency,
        amount: payload.amount ?? null,
        created_at: new Date().toISOString(),
      };

      setInvoices((prev: InvoiceRecord[]) => [created, ...prev]);
      setSelectedInvoice(created);
      setSuccess("Invoice processed successfully.");
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Request timed out after 45 seconds.");
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Unexpected error while processing invoice.");
      }
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">FinSight</h1>
          <p className="text-sm text-gray-500">
            {user?.email ? `Signed in as ${user.email}` : "Guest / Unauthenticated session"}
          </p>
        </div>

        <label className="flex items-center gap-2 text-sm font-medium">
          <span>Base Currency</span>
          <select
            value={baseCurrency}
            onChange={(e) => setBaseCurrency(e.target.value as CurrencyCode)}
            className="rounded border px-3 py-1.5"
          >
            {CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
      </header>

      <form onSubmit={handleProcessInvoice} className="space-y-4 rounded border p-4">
        <div>
          <input
            type="file"
            accept="image/*,application/pdf"
            onChange={handleFileChange}
            className="block w-full text-sm"
          />
          {fileName && <p className="mt-1 text-sm text-gray-600">Selected: {fileName}</p>}
        </div>

        {preview && (
          <img
            src={preview}
            alt="Invoice preview"
            className="max-h-64 rounded border object-contain"
          />
        )}

        <button
          type="submit"
          disabled={loading}
          className="rounded bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {loading ? "Processing (up to 45s)..." : "Analyze Invoice"}
        </button>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {success && <p className="text-sm text-green-600">{success}</p>}
      </form>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Recent Invoices ({invoices.length})</h2>
        {invoices.length === 0 ? (
          <p className="text-sm text-gray-500">No invoices yet.</p>
        ) : (
          <ul className="divide-y rounded border">
            {invoices.map((inv: InvoiceRecord) => (
              <li
                key={inv.id}
                onClick={() => setSelectedInvoice(inv)}
                className="flex cursor-pointer items-center justify-between p-3 hover:bg-gray-50"
              >
                <span className="font-medium">{inv.file_name}</span>
                <span className="text-sm text-gray-600">
                  {inv.currency} {inv.amount ?? "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selectedInvoice && (
        <section className="rounded border bg-gray-50 p-4 text-sm">
          <h3 className="font-semibold">Selected Invoice</h3>
          <pre className="mt-2 overflow-x-auto">{JSON.stringify(selectedInvoice, null, 2)}</pre>
        </section>
      )}
    </main>
  );
}
