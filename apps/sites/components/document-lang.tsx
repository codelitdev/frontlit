"use client";

import { useEffect } from "react";

/** Keeps `<html lang>` in step on client navigation; the root layout says "en". */
export function DocumentLang({ lang }: { lang: string }) {
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = "en";
    };
  }, [lang]);
  return null;
}
