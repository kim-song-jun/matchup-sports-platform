import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { ADMIN_INPUT_CLASS, ADMIN_TEXTAREA_CLASS, AdminButton } from '@/components/admin';
import { CoverImageUploader } from '@/components/admin/tournaments/cover-image-uploader';
import { randomUuid } from '@/lib/uuid';
import type {
  CampaignFaqForm,
  CampaignHighlightForm,
  TournamentCampaignForm,
  TournamentCampaignFormErrors,
} from './tournament-campaign-admin-model';

type CollectionsProps = {
  readonly form: TournamentCampaignForm;
  readonly errors: TournamentCampaignFormErrors;
  readonly faqSectionTitleField: ReactNode;
  readonly onHighlightsChange: (items: readonly CampaignHighlightForm[]) => void;
  readonly onHighlightImageSelect: (index: number, file: File) => void;
  readonly onHighlightImageClear: (index: number) => void;
  readonly uploadingHighlightIndex: number | null;
  readonly imageUploadDisabled: boolean;
  readonly onFaqChange: (items: readonly CampaignFaqForm[]) => void;
};

export function TournamentCampaignEditorCollections({
  form,
  errors,
  faqSectionTitleField,
  onHighlightsChange,
  onHighlightImageSelect,
  onHighlightImageClear,
  uploadingHighlightIndex,
  imageUploadDisabled,
  onFaqChange,
}: CollectionsProps) {
  return (
    <>
      <EditorCollectionSection
        title="참가할 이유"
        count={`${form.highlights.length}/8`}
        error={errors.highlights}
        addLabel="참가할 이유 추가"
        addDisabled={form.highlights.length >= 8}
        onAdd={() => onHighlightsChange([
          ...form.highlights,
          { _key: randomUuid(), title: '', body: '', imageUrl: '' },
        ])}
      >
        {form.highlights.map((item, index) => (
          <div key={item._key ?? `highlight-${index}`} className="border-t border-[var(--list-row-border)] pt-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">참가할 이유 {index + 1}</p>
              <div className="flex items-center gap-2">
                <ReorderButtons
                  upLabel={`참가할 이유 ${index + 1} 위로`}
                  downLabel={`참가할 이유 ${index + 1} 아래로`}
                  disableUp={index === 0}
                  disableDown={index === form.highlights.length - 1}
                  onUp={() => onHighlightsChange(moveItem(form.highlights, index, index - 1))}
                  onDown={() => onHighlightsChange(moveItem(form.highlights, index, index + 1))}
                />
                <RemoveButton
                  label={`참가할 이유 ${index + 1} 삭제`}
                  onClick={() => onHighlightsChange(form.highlights.filter((_, itemIndex) => itemIndex !== index))}
                />
              </div>
            </div>
            <div className="grid gap-3">
              <CollectionField
                label={`참가할 이유 ${index + 1} 제목`}
                value={item.title}
                maxLength={100}
                onChange={(title) => onHighlightsChange(replaceHighlight(form.highlights, index, { ...item, title }))}
              />
              <CollectionField
                label={`참가할 이유 ${index + 1} 내용`}
                value={item.body}
                maxLength={500}
                multiline
                onChange={(body) => onHighlightsChange(replaceHighlight(form.highlights, index, { ...item, body }))}
              />
              <CoverImageUploader
                label={`참가할 이유 ${index + 1} 이미지`}
                value={item.imageUrl || null}
                onSelectFile={(file) => onHighlightImageSelect(index, file)}
                onClear={() => onHighlightImageClear(index)}
                uploading={uploadingHighlightIndex === index}
                disabled={imageUploadDisabled}
                helperText="JPG, PNG, WebP · 큰 사진은 올릴 때 자동으로 줄여요. 해당 참가 이유 카드에 표시돼요."
                previewAlt={item.imageUrl ? `참가할 이유 ${index + 1} 이미지 미리보기` : `참가할 이유 ${index + 1} 이미지 예시`}
              />
            </div>
          </div>
        ))}
      </EditorCollectionSection>

      {faqSectionTitleField}

      <EditorCollectionSection
        title="FAQ"
        count={`${form.faq.length}/12`}
        error={errors.faq}
        addLabel="FAQ 추가"
        addDisabled={form.faq.length >= 12}
        onAdd={() => onFaqChange([...form.faq, { _key: randomUuid(), question: '', answer: '' }])}
      >
        {form.faq.map((item, index) => (
          <div key={item._key ?? `faq-${index}`} className="border-t border-[var(--list-row-border)] pt-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">FAQ {index + 1}</p>
              <div className="flex items-center gap-2">
                <ReorderButtons
                  upLabel={`FAQ ${index + 1} 위로`}
                  downLabel={`FAQ ${index + 1} 아래로`}
                  disableUp={index === 0}
                  disableDown={index === form.faq.length - 1}
                  onUp={() => onFaqChange(moveItem(form.faq, index, index - 1))}
                  onDown={() => onFaqChange(moveItem(form.faq, index, index + 1))}
                />
                <RemoveButton
                  label={`FAQ ${index + 1} 삭제`}
                  onClick={() => onFaqChange(form.faq.filter((_, itemIndex) => itemIndex !== index))}
                />
              </div>
            </div>
            <div className="grid gap-3">
              <CollectionField
                label={`FAQ ${index + 1} 질문`}
                value={item.question}
                maxLength={200}
                onChange={(question) => onFaqChange(replaceFaq(form.faq, index, { ...item, question }))}
              />
              <CollectionField
                label={`FAQ ${index + 1} 답변`}
                value={item.answer}
                maxLength={1000}
                multiline
                onChange={(answer) => onFaqChange(replaceFaq(form.faq, index, { ...item, answer }))}
              />
            </div>
          </div>
        ))}
      </EditorCollectionSection>
    </>
  );
}

function EditorCollectionSection({
  title,
  count,
  error,
  addLabel,
  addDisabled,
  onAdd,
  children,
}: {
  readonly title: string;
  readonly count: string;
  readonly error?: string;
  readonly addLabel: string;
  readonly addDisabled: boolean;
  readonly onAdd: () => void;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid gap-3" aria-label={`${title} 편집`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{title}</h3>
          <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] tabular-nums">{count}</span>
        </div>
        <AdminButton
          type="button"
          variant="secondary"
          size="sm"
          disabled={addDisabled}
          onClick={onAdd}
          icon={<Plus size={14} aria-hidden="true" />}
        >
          {addLabel}
        </AdminButton>
      </div>
      {error ? <p className="text-[length:var(--font-size-caption)] text-[var(--red700)]" role="alert">{error}</p> : null}
      {children}
    </section>
  );
}

function CollectionField({
  label,
  value,
  maxLength,
  multiline = false,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly maxLength: number;
  readonly multiline?: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">{label}</span>
      {multiline ? (
        <textarea className={ADMIN_TEXTAREA_CLASS} rows={3} maxLength={maxLength} value={value} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input className={ADMIN_INPUT_CLASS} maxLength={maxLength} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
  );
}

function ReorderButtons({
  upLabel,
  downLabel,
  disableUp,
  disableDown,
  onUp,
  onDown,
}: {
  readonly upLabel: string;
  readonly downLabel: string;
  readonly disableUp: boolean;
  readonly disableDown: boolean;
  readonly onUp: () => void;
  readonly onDown: () => void;
}) {
  return (
    <>
      <button
        type="button"
        aria-label={upLabel}
        disabled={disableUp}
        onClick={onUp}
        className="relative tm-admin-hit flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ArrowUp size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={downLabel}
        disabled={disableDown}
        onClick={onDown}
        className="relative tm-admin-hit flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ArrowDown size={15} aria-hidden="true" />
      </button>
    </>
  );
}

function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

function RemoveButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="relative tm-admin-hit flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--red50)] hover:text-[var(--red700)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2">
      <Trash2 size={15} aria-hidden="true" />
    </button>
  );
}

function replaceHighlight(items: readonly CampaignHighlightForm[], index: number, next: CampaignHighlightForm) {
  return items.map((item, itemIndex) => itemIndex === index ? next : item);
}

function replaceFaq(items: readonly CampaignFaqForm[], index: number, next: CampaignFaqForm) {
  return items.map((item, itemIndex) => itemIndex === index ? next : item);
}
