// R6 y R17 de la 2.1: en el texto de un script, `***` en lugar de cada valor y de cada credencial.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hideScriptValues } from "../src/analysis/facts/script-values";
import { factsOf, values } from "./facts-helpers";

const S = "Centinela9x7Q";

describe("R6: variables escritas en un script", () => {
  it.each([
    [`NODE_ENV=production next build`, `NODE_ENV=*** next build`],
    [`tsc && API_KEY=${S} node .`, `tsc && API_KEY=*** node .`],
    [`a; B=${S} b | C=${S} c`, `a; B=*** b | C=*** c`],
    [`cross-env CI=1 A="x ${S}" vitest`, `cross-env CI=*** A=*** vitest`],
    [`env A='x ${S}' node .`, `env A=*** node .`],
    [`export A=${S} && node .`, `export A=*** && node .`],
    [`set A=x ${S} && node .`, `set A=*** && node .`],
    [`set "A=x ${S}" && node .`, `set "A=***" && node .`],
    [`docker run -e A=${S} -p 80:80 img`, `docker run -e A=*** -p 80:80 img`],
    [`docker run -e "A=x ${S}" img`, `docker run -e "A=***" img`],
    [`docker run --env=A=${S} img`, `docker run --env=A=*** img`],
    [`docker run -eA=${S} img`, `docker run -eA=*** img`],
    [`docker build --build-arg A=${S} .`, `docker build --build-arg A=*** .`],
    [`pwsh -c "$env:A='x ${S}'; run"`, `pwsh -c "$env:A=***"`],
    [`$env:A = "x ${S}"; node .`, `$env:A = ***; node .`],
    [`A=\\"x ${S}\\" node .`, `A=*** node .`],
    [`sh -c \\"A=x ${S}\\"`, `sh -c \\"A=***\\"`],
    [`bash -c 'cd web && A=${S} npm start'`, `bash -c 'cd web && A=*** npm start'`],
    [`node -e "process.env.A='${S}'"`, `node -e "process.env.A=***"`],
    [`A=$(cat ${S}) node .`, `A=*** node .`],
    [`A=a"b ${S}"c node .`, `A=*** node .`],
    [`PATH+=:${S} run`, `PATH+=*** run`],
    [`A=\${B:-${S}} node .`, `A=*** node .`],
    [`node . \${B:-${S}}`, `node . \${B:-***}`],
    [`java -DdbPassword=${S} -jar a.jar`, `java -DdbPassword=*** -jar a.jar`],
    [`esbuild --define:API=${S} a.js`, `esbuild --define:API=*** a.js`],
    [`echo don't && A='x ${S}' node .`, `echo don't && A=*** node .`],
    [`cmd /c set A=x ${S} && node .`, `cmd /c set A=*** && node .`],
    [`npm config set registry=${S} --global`, `npm config set registry=*** --global`],
    [`docker run -e "A=" ${S}`, `docker run -e "A=" ${S}`],
    [`set A='x&&${S}' && b`, `set A=*** && b`],
    [`echo don't && cli --password "a"'b ${S}'`, `echo don't && cli --password ***`],
  ])("%s", (command, hidden) => {
    expect(hideScriptValues(command)).toBe(hidden);
  });

  it.each([
    `vite build --mode=production --port=3000 --base=/app/`,
    `docker run -p 80:80 img`,
    `mkdir -p dist/a && cp -r a dist`,
    `git push -u origin main`,
    `git push -fu origin main`,
    `docker run -itu 1000:1000 img`,
    `docker run -u 1000:1000 img`,
    `docker run -u $(id -u):$(id -g) img`,
    `psql -p 5432 -h localhost`,
    `mysql -p db`,
    `echo ab | docker login -u yo --password-stdin`,
    `next build --no-token build`,
    `tsc -p tsconfig.json --outDir dist`,
    `node --env-file=.env server.js`,
    `dotnet publish -p:Configuration=Release`,
    `[ "$A" == "b" ] && echo ok`,
    `next build`,
  ])("no toca %s", (command) => {
    expect(hideScriptValues(command)).toBe(command);
  });
});

describe("R6: credenciales pasadas como opción", () => {
  it.each([
    [`cli --password=${S} run`, `cli --password=*** run`],
    [`cli --password ${S} run`, `cli --password *** run`],
    [`cli --pass "x ${S}" run`, `cli --pass *** run`],
    [`cli --token ${S}`, `cli --token ***`],
    [`cli --client-secret='x ${S}'`, `cli --client-secret=***`],
    [`cli --api-key ${S}`, `cli --api-key ***`],
    [`cli --authToken=${S}`, `cli --authToken=***`],
    [`curl -u admin:${S} http://h`, `curl -u admin:*** http://h`],
    [`curl --user "admin:x ${S}" h`, `curl --user "admin:***" h`],
    [`curl --user=admin:${S} h`, `curl --user=admin:*** h`],
    [`curl -uadmin:${S} h`, `curl -uadmin:*** h`],
    [`curl -sSu admin:${S} h`, `curl -sSu admin:*** h`],
    [`curl -ku "admin:${S}" h`, `curl -ku "admin:***" h`],
    [`cli --secret-key ${S}`, `cli --secret-key ***`],
    [`cli --secret_key=${S}`, `cli --secret_key=***`],
    [`redis-server --requirepass ${S}`, `redis-server --requirepass ***`],
    [`keytool -storepass ${S} -keypass ${S}`, `keytool -storepass *** -keypass ***`],
    [`curl -U admin:${S} h`, `curl -U admin:*** h`],
    [`curl --proxy-user admin:${S} h`, `curl --proxy-user admin:*** h`],
    [`echo don't && cli --token '${S}'`, `echo don't && cli --token ***`],
    [`curl -H "Authorization: Bearer ${S}" h`, `curl -H "Authorization:***" h`],
    [`curl -H 'X-API-Key: ${S}' h`, `curl -H 'X-API-Key:***' h`],
    [`mysql -u root -p${S} db`, `mysql -u root -p*** db`],
    [`mysqldump -p"x ${S}" db`, `mysqldump -p*** db`],
    [`sshpass -p ${S} ssh h`, `sshpass -p *** ssh h`],
    [`redis-cli -a ${S} ping`, `redis-cli -a *** ping`],
    [`docker login -u yo -p ${S}`, `docker login -u yo -p ***`],
    [`bash -c "mysql -p${S}"`, `bash -c "mysql -p***"`],
  ])("%s", (command, hidden) => {
    expect(hideScriptValues(command)).toBe(hidden);
  });

  it.each([`A="x ${S}`, `cli --token 'x ${S}`, `set "A=${S} && x`, `A=$(x ${S}`, `A=\\"x ${S}`])(
    "con las comillas sin cerrar tapa hasta el final: %s",
    (command) => {
      expect(hideScriptValues(command)).not.toContain(S);
      expect(hideScriptValues(command).endsWith("***")).toBe(true);
    },
  );

  it("fallo 36: fast-check, una asignación no enseña su valor esté donde esté", async () => {
    const before = fc.constantFrom("", "tsc && ", "a; ", "a | ", "cross-env ", "env ", "export ");
    const quote = fc.constantFrom(`"`, `'`, ``);
    await fc.assert(
      fc.property(before, quote, fc.boolean(), (start, q, hasSpace) => {
        const value = `${q}x${hasSpace && q !== "" ? " " : ""}${S}${q}`;
        expect(hideScriptValues(`${start}A_B=${value} node .`)).toBe(`${start}A_B=*** node .`);
      }),
      { numRuns: 60 },
    );
  });

  it.each([
    "a=".repeat(130_000),
    `"`.repeat(256_000),
    `\\"`.repeat(128_000),
    `$(`.repeat(128_000),
    `A=$(`.repeat(64_000),
    `\${A:-`.repeat(50_000),
    `--token `.repeat(32_000),
    `-u `.repeat(80_000),
    ` `.repeat(256_000),
    `$env:A `.repeat(36_000),
  ])("R23: un script hostil se tapa en menos de 1 s (%#)", (command) => {
    const start = performance.now();
    hideScriptValues(command);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("R17 y R20: el script publicado", () => {
  it("sale tapado, con su sitio, y quién lanza las pruebas se sigue sabiendo", async () => {
    const model = await factsOf({
      "package.json": JSON.stringify({
        scripts: { test: `CI=${S} vitest run`, db: `mysql -p${S}` },
        devDependencies: { vitest: "^4" },
      }),
    });
    expect(values(model.facts.scripts)).toEqual([
      { name: "test", command: "CI=*** vitest run" },
      { name: "db", command: "mysql -p***" },
    ]);
    expect(values(model.facts.tests)).toEqual([{ framework: "Vitest", script: "test" }]);
    expect(JSON.stringify([model.facts, model.diagnostics])).not.toContain(S);
  });
});
