"use client";

import { useState } from "react";
import { Button } from "../../components/button";
import { es } from "../../texts/es";

/** Para ver la página de error general. */
export function CrashButton() {
  const [crashed, setCrashed] = useState(false);
  if (crashed) throw new Error("Fallo provocado desde las muestras");
  return <Button onClick={() => setCrashed(true)}>{es.samples.crash}</Button>;
}
