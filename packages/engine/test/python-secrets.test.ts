// Ninguna clave escrita al estilo de Python llega al modelo ni a lo que se exporta (R21 y R24 de
// la 1.5). Se mira el proyecto entero ya analizado, no solo la función que tapa.
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";

/** Cada forma con su clave, para saber cuál se ha escapado. */
let next = 0;
const found: string[] = [];
const key = () => {
  next += 1;
  found.push(`Zq${next}-k3y`);
  return found.at(-1) as string;
};

const source = () => `"""Cliente.

password = "${key()}"

Example:
    >>> client = Client(api_key="${key()}")
    >>> os.environ.get("SECRET_KEY", "${key()}")
"""

from typing import Annotated, Final, NewType, Optional, TypeAlias

API_KEY: Final = "${key()}"
TOKEN: TypeAlias = "${key()}"
SECRET = b"${key()}"
Sku = NewType("Sku", str)


@app.route("/x", token="${key()}")
@patch.dict(os.environ, {"API_KEY": "${key()}"})
@cached(secret=os.getenv("SECRET_KEY", "${key()}"))
def decorated():
    pass


def defaults(
    password: str | None = "${key()}",
    token: Optional[str] = "${key()}",
    api_key: bytes = b"${key()}",
    secret: str = r"${key()}",
    pwd="""${key()}""",
    passwd: str = ("${key()}"),
    a=os.getenv("API_KEY", "${key()}"),
    b=os.environ.get("SECRET_KEY", "${key()}"),
    c=os.getenv("TOKEN") or "${key()}",
    client_secret: str = Field("${key()}"),
    auth_token: str = Query(default="${key()}"),
    db_password: str = os.getenv("DB", "${key()}"),
):
    """Con valores por defecto.

    Args:
        password (str): Por defecto password="${key()}".
        token: str = "${key()}"

    Returns:
        str: El token = "${key()}".

    Raises:
        ValueError: Si secret = "${key()}".

    Deprecated:
        api_key = "${key()}"
    """


def annotated(x: Annotated[str, Meta(password="${key()}")]) -> Literal["token=${key()}"]:
    """:param x: password="${key()}"."""


class Base(Model, password="${key()}"):
    """secret_key = "${key()}"."""

    token: str = "${key()}"
    """token = "${key()}"."""


login = lambda password="${key()}": password
`;

describe("claves escritas en Python", () => {
  it("no llegan al modelo ni a la exportación, y el archivo se entiende igual", async () => {
    const text = source();
    const project = await analyze({ "a.py": text });
    const model = JSON.stringify(project.model);
    expect(found.filter((each) => model.includes(each))).toEqual([]);
    const exported = [...pages(project).values()].join("\n");
    expect(found.filter((each) => exported.includes(each))).toEqual([]);
    expect(project.model.files[0]?.status).toEqual({ kind: "analyzed" });
    expect(project.sources[0]?.[1]).toBe(text);
    // Las firmas siguen ahí, tapadas.
    expect(exported).toContain('password: str | None = "***"');
  });
});
