"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { ImagePickerContextProvider } from "@frontlit/text-editor";
import { ImageUploadDialog } from "@frontlit/media-uploader";
import { MediaLibraryProvider } from "@/components/media/media-library-provider";

export function ImagePickerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<
    ((value: { src: string; alt?: string } | null) => void) | null
  >(null);

  const pickImage = useCallback(() => {
    return new Promise<{ src: string; alt?: string } | null>((resolve) => {
      pending.current = resolve;
      setOpen(true);
    });
  }, []);

  function finish(value: { src: string; alt?: string } | null) {
    pending.current?.(value);
    pending.current = null;
    setOpen(false);
  }

  return (
    <MediaLibraryProvider>
      <ImagePickerContextProvider pickImage={pickImage}>
        {children}
        <ImageUploadDialog
          open={open}
          onOpenChange={(next) => {
            if (next) setOpen(true);
            else finish(null);
          }}
          onSelect={(image) => finish({ src: image.src, alt: image.alt })}
        />
      </ImagePickerContextProvider>
    </MediaLibraryProvider>
  );
}
