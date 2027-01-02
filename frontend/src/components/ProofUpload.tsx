"use client";

import { useState } from "react";
import { fileError } from "@/components/RenewalModal";
import { uploadAttachment } from "@/services/api";
import type { Attachment } from "@/types/domain";

export const MAX_PROOF_MB = 2; // same limit as the server: the bills stay in the bucket
const MAX_FILES = 5;

export const proofError = (f: { name: string; size: number }): string | null =>
  fileError(f) ?? (f.size > MAX_PROOF_MB * 1024 * 1024 ? `File is too large (maximum ${MAX_PROOF_MB} MB)` : null);

/** Bills of a daily payment (images or PDF): each file is uploaded as soon as it is picked. */
export default function ProofUpload({ value, onChange, onBusy, onError, label, disabled, path = "/settlements/attachments" }: {
  value: Attachment[]; onChange: (next: Attachment[]) => void; onBusy?: (busy: boolean) => void; onError: (message: string) => void; label: string; disabled?: boolean; path?: string;
}) {
  const [uploading, setUploading] = useState(false);
  async function add(files: File[]) {
    if (!files.length) return;
    const picked = files.slice(0, Math.max(0, MAX_FILES - value.length));
    const problems = files.length > picked.length ? [`Only ${MAX_FILES} attachments are allowed`] : [];
    const done = [...value];
    setUploading(true);
    onBusy?.(true);
    for (const file of picked) {
      const bad = proofError(file);
      if (bad) { problems.push(`${file.name}: ${bad}`); continue; }
      try {
        done.push(await uploadAttachment(file, path));
      } catch (e) {
        problems.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    onChange(done);
    setUploading(false);
    onBusy?.(false);
    if (problems.length) onError(problems.join("; "));
  }
  return (
    <div className="chg-files">
      <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={disabled || uploading || value.length >= MAX_FILES} aria-label={label}
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void add(files); }} />
      {uploading && <small className="muted">Uploading…</small>}
      {value.map((x) => (
        <span key={x.key} className="chg-file">
          {x.name}
          <button type="button" className="icon-btn" disabled={disabled || uploading} aria-label={`Remove ${x.name}`} onClick={() => onChange(value.filter((y) => y.key !== x.key))}>✕</button>
        </span>
      ))}
    </div>
  );
}
