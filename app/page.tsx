
function prepareImageForUpload(file: File): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          reject(new Error('Could not read file'));
          return;
        }
        const img = new Image();
        img.onload = () => {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            const base64 = (reader.result as string).split(',')[1] || '';
            resolve({ base64, mimeType: file.type, previewUrl: reader.result as string });
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const outMime = 'image/jpeg';
          const compressedUrl = canvas.toDataURL(outMime, 0.8);
          resolve({
            base64: compressedUrl.split(',')[1] || '',
            mimeType: outMime,
            previewUrl: compressedUrl,
          });
        };
        img.onerror = () => reject(new Error('Could not load image'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }

  async function processFile(file: File) {
    if (!user) return;
    if (!file.type.startsWith('image/')) {
      setError('Please upload an image file (PNG, JPG, or WEBP).');
      return;
    }

    setError(null);
    setSuccess(null);
    setLoading(true);
    setFileName(file.name);

    const controller = new AbortController();
    const clientTimeout = setTimeout(() => controller.abort(), 45000);

    try {
      const { base64, mimeType, previewUrl } = await prepareImageForUpload(file);
      setPreview(previewUrl);

      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ imageBase64: base64, mimeType }),
      });

      const extracted = await res.json();
      if (!res.ok) throw new Error(extracted.error || 'Extraction failed');

      const isDup = invoices.some(
        (inv) =>
          (extracted.invoice_number && inv.invoice_number === extracted.invoice_number) ||
          (extracted.vendor_name &&
            inv.vendor_name?.toLowerCase() === extracted.vendor_name.toLowerCase() &&
            Number(inv.total_amount) === Number(extracted.total_amount))
      );

      const { data: saved, error: dbError } = await supabase
        .from('invoices')
        .insert([
          {
            invoice_number: extracted.invoice_number,
            vendor_name: extracted.vendor_name,
            invoice_date: extracted.invoice_date,
            due_date: extracted.due_date,
            total_amount: extracted.total_amount,
            tax_amount: extracted.tax_amount ?? 0,
            currency: extracted.currency || baseCurrency,
            line_items: extracted.line_items || [],
            status: 'Pending',
            user_id: user.id,
            uploaded_by: user.email,
          },
        ])
        .select()
        .single();

      if (dbError) throw new Error(dbError.message);

      setInvoices((prev) => [saved, ...prev]);
      setSelectedInvoice(saved);
      setSuccess(
        isDup
          ? `Saved "${extracted.vendor_name || file.name}" — warning: possible duplicate detected.`
          : `Extracted "${extracted.vendor_name || file.name}" and saved to your workspace.`
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setError('Request timed out. Please check your connection or try again.');
      } else {
        setError(err?.message || 'Something went wrong during extraction.');
      }
    } finally {
      clearTimeout(clientTimeout);
      setLoading(false);
    }
  }