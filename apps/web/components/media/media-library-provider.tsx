"use client";

import type { ReactNode } from "react";
import { ImageUploaderProvider } from "@frontlit/media-uploader";
import {
  loadLibrary,
  searchUnsplashAdapter,
  toLibraryImage,
} from "@/lib/frontlit-image-uploader";
import { useLibraryUpload } from "@/lib/use-library-upload";

/**
 * Library adapters for `ImageUploadDialog`. Every workspace page loads this
 * file, so it must not import `@frontlit/text-editor`, which carries TipTap.
 */
export function MediaLibraryProvider({ children }: { children: ReactNode }) {
  const { uploadToLibrary, isUploading, uploadProgress, cancelUpload } =
    useLibraryUpload();

  return (
    <ImageUploaderProvider
      uploadNotice="Library uploads are public and accessible by URL immediately, before you publish this document."
      uploadMedia={async (file, meta) =>
        toLibraryImage(await uploadToLibrary(file, meta))
      }
      listMedia={loadLibrary}
      searchUnsplash={searchUnsplashAdapter}
      isUploading={isUploading}
      uploadProgress={uploadProgress}
      cancelUpload={cancelUpload}
    >
      {children}
    </ImageUploaderProvider>
  );
}
