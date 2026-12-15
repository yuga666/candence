import { useRef, useState } from 'react';
import { Film, ImagePlus, LoaderCircle, X } from 'lucide-react';
import type { MediaItem } from '../../shared/types';
import { useApp } from '../lib/store';
import { cx } from './ui';

const MAX_BYTES = 500 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm';

export function MediaUploader({ media, onChange, disabled }: { media: MediaItem[]; onChange: (m: MediaItem[]) => void; disabled?: boolean }) {
  const { uploadMedia, removeMedia, toast } = useApp();
  const [uploading, setUploading] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(media);
  latest.current = media;

  async function add(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (!ACCEPT.split(',').includes(file.type)) {
        toast({ tone: 'error', message: `${file.name} isn't a supported type. Use JPG, PNG, GIF, WebP, MP4, MOV or WebM.` });
        continue;
      }
      if (file.size > MAX_BYTES) {
        toast({ tone: 'error', message: `${file.name} is over 500 MB. Compress it and try again.` });
        continue;
      }
      setUploading((u) => [...u, file.name]);
      try {
        const item = await uploadMedia(file);
        latest.current = [...latest.current, item];
        onChange(latest.current);
      } catch (e) {
        toast({ tone: 'error', message: (e as Error).message });
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
      }
    }
  }

  function remove(item: MediaItem) {
    onChange(media.filter((m) => m.path !== item.path));
    void removeMedia(item).catch(() => {});
  }

  return (
    <div>
      {!disabled && (
        <div
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}
          className={cx('flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-4 py-5 text-center transition-colors',
            over ? 'border-accent bg-accent/10' : 'border-line-strong hover:border-accent/60 hover:bg-surface-2')}
        >
          <ImagePlus className="size-5 text-muted" />
          <p className="text-sm"><span className="font-medium text-accent">Upload media</span> <span className="text-muted">or drag files here</span></p>
          <p className="text-xs text-faint">Images or video, up to 500 MB each</p>
          <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { if (e.target.files) void add(e.target.files); e.target.value = ''; }} />
        </div>
      )}
      {(media.length > 0 || uploading.length > 0) && (
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {media.map((m) => (
            <div key={m.path} className="group relative aspect-square overflow-hidden rounded-lg border border-line bg-surface-2">
              {m.type === 'video'
                ? <video src={m.url} className="size-full object-cover" muted playsInline preload="metadata" />
                : <img src={m.url} alt={m.name} className="size-full object-cover" />}
              {m.type === 'video' && <Film className="absolute bottom-1.5 left-1.5 size-4 text-white drop-shadow" />}
              {!disabled && (
                <button onClick={() => remove(m)} aria-label={`Remove ${m.name}`}
                  className="absolute right-1 top-1 rounded-md bg-black/70 p-1 text-white opacity-100 transition-opacity hover:bg-black sm:opacity-0 sm:group-hover:opacity-100">
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          ))}
          {uploading.map((name) => (
            <div key={name} className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-line bg-surface-2 p-2 text-center">
              <LoaderCircle className="size-4 animate-spin text-muted" />
              <span className="w-full truncate text-[10px] text-faint">{name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
