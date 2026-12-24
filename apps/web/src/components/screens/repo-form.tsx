"use client";

import { type FormEvent, type RefObject, useId, useRef, useState } from "react";
import { isRef, parseRepoAddress, type RepoRequest } from "../../input/github";
import type { RepoValues } from "../../project/store";
import { es } from "../../texts/es";
import { Button } from "../button";
import { Notice } from "../notice";

/**
 * Los campos no llevan `name`: si el formulario llegara a enviarse solo, el nombre del repositorio
 * acabaría en la URL.
 */
export function RepoForm({
  addressRef,
  values,
  onChange,
  disabled,
  error,
  onSubmit,
}: {
  addressRef: RefObject<HTMLInputElement | null>;
  values: RepoValues;
  onChange: (values: RepoValues) => void;
  disabled: boolean;
  /** El fallo de la última descarga. */
  error: string | null;
  onSubmit: (request: RepoRequest) => void;
}) {
  const id = useId();
  const refField = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState<"address" | "ref" | null>(null);

  function changeAddress(address: string) {
    const found = parseRepoAddress(address)?.ref;
    // La rama que puso la dirección anterior se va con ella; la escrita a mano se queda.
    const before = parseRepoAddress(values.address)?.ref;
    const ref = found ?? (before && values.ref === before ? "" : values.ref);
    setInvalid(null);
    onChange({ address, ref });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = parseRepoAddress(values.address);
    const ref = values.ref.trim();
    if (!found) {
      setInvalid("address");
      addressRef.current?.focus();
    } else if (ref !== "" && !isRef(ref)) {
      setInvalid("ref");
      refField.current?.focus();
    } else {
      onSubmit({ ...found, ref: ref || null });
    }
  }

  const message =
    invalid === "address"
      ? es.home.repo.badAddress
      : invalid === "ref"
        ? es.home.repo.badRef
        : error;
  const messageId = `${id}-error`;
  const noticeId = `${id}-notice`;

  return (
    <form method="post" noValidate onSubmit={submit} className="repo-form">
      <label className="repo-address">
        <span>{es.home.repo.address}</span>
        <input
          ref={addressRef}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="field"
          placeholder={es.home.repo.addressExample}
          value={values.address}
          disabled={disabled}
          aria-invalid={invalid === "address" || undefined}
          // El error de la rama describe el campo de la rama, no este.
          aria-describedby={message && invalid !== "ref" ? `${messageId} ${noticeId}` : noticeId}
          onChange={(event) => changeAddress(event.target.value)}
        />
      </label>
      <label className="repo-ref">
        <span>{es.home.repo.ref}</span>
        <input
          ref={refField}
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="field"
          placeholder={es.home.repo.refExample}
          value={values.ref}
          disabled={disabled}
          aria-invalid={invalid === "ref" || undefined}
          aria-describedby={invalid === "ref" ? messageId : undefined}
          onChange={(event) => {
            setInvalid(null);
            onChange({ ...values, ref: event.target.value });
          }}
        />
      </label>
      <Button type="submit" disabled={disabled}>
        {es.home.repo.submit}
      </Button>
      {/* Está siempre, para que el lector de pantalla oiga el error al aparecer. */}
      <div id={messageId} className="repo-message" aria-live="polite">
        {message && <Notice kind="error">{message}</Notice>}
      </div>
      <p id={noticeId} className="repo-message text-faded text-sm">
        {es.home.repo.notice}
      </p>
    </form>
  );
}
