import { msg } from "./i18n.ts";
import React, { useRef, useState } from "react";

import { createPortal } from "react-dom";

export function ImagePreview({ src, alt }: { src: string; alt: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState<string>();
  if (failed === src)
    return <span role="status">{alt}{msg(" (preview unavailable, check the original file)")}</span>;
  return (
    <>
      <button
        type="button"
        className="image-preview"
        aria-label={msg("View original image: ") + alt}
        onClick={() => dialog.current?.showModal()}
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(src)}
        />
      </button>
      {createPortal(
        <dialog ref={dialog} className="image-dialog" aria-label={alt}>
          <button
            type="button"
            autoFocus
            onClick={() => dialog.current?.close()}
          >{msg("Close")}</button>
          <img src={src} alt={alt} loading="lazy" />
        </dialog>,
        document.body,
      )}
    </>
  );
}
