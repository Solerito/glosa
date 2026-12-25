// De quién depende cada archivo en C# (R1 a R5 de la 3.4).
import { describe, expect, it } from "vitest";
import { link, relationLine } from "./linking-helpers";

const imports = async (files: Record<string, string>) => {
  const result = await link(files);
  expect(result.diagnostics.filter(({ code }) => code === "unresolved-import")).toEqual([]);
  return result.relations.filter(({ kind }) => kind === "imports").map(relationLine);
};

const user = "namespace App.Models;\npublic class User {}\n";

describe("using (R1 a R3)", () => {
  it("une con el archivo del tipo que se nombra, y no con todos los del namespace", async () => {
    const files = {
      "Models/User.cs": user,
      "Models/Order.cs": "namespace App.Models;\npublic class Order {}\n",
      "Api/A.cs": "using App.Models;\nnamespace App.Api;\nclass A { User u; }\n",
      "Api/B.cs": "using App.Models;\nnamespace App.Api;\nclass B { }\n",
    };
    expect(await imports(files)).toEqual(["Api/A.cs imports Models/User.cs"]);
  });

  it("using static y alias nombran su tipo", async () => {
    const files = {
      "M.cs": "namespace Lib { public static class Maths {} public class Deep {} }\n",
      "A.cs": "using static Lib.Maths;\nclass A { }\n",
      "B.cs": "using D = Lib.Deep;\nclass B { D d; }\n",
    };
    expect(await imports(files)).toEqual(["A.cs imports M.cs", "B.cs imports M.cs"]);
  });

  it("global using vale para los de su proyecto, y no para otro", async () => {
    const files = {
      "One/One.csproj": "<Project></Project>",
      "One/Usings.cs": "global using Shared;\n",
      "One/A.cs": "namespace One;\nclass A { Thing t; }\n",
      "Two/Two.csproj": "<Project></Project>",
      "Two/B.cs": "namespace Two;\nclass B { Thing t; }\n",
      "Lib/Thing.cs": "namespace Shared;\npublic class Thing {}\n",
    };
    expect(await imports(files)).toEqual(["One/A.cs imports Lib/Thing.cs"]);
  });

  it("los Using de un .csproj y de Directory.Build.props también abren", async () => {
    const files = {
      "Directory.Build.props":
        '<Project><ItemGroup><Using Include="Shared" /></ItemGroup></Project>',
      "One/One.csproj": '<Project><ItemGroup><Using Include="Extra"/></ItemGroup></Project>',
      "One/A.cs": "namespace One;\nclass A { Thing t; Other o; }\n",
      "Lib/Thing.cs": "namespace Shared;\npublic class Thing {}\n",
      "Lib/Other.cs": "namespace Extra;\npublic class Other {}\n",
    };
    expect(await imports(files)).toEqual([
      "One/A.cs imports Lib/Thing.cs",
      "One/A.cs imports Lib/Other.cs",
    ]);
  });

  it("sin using se ven los del propio namespace y los que lo contienen (R2)", async () => {
    const files = {
      "x/Root.cs": "namespace App;\npublic class Root {}\n",
      "y/Peer.cs": "namespace App.Api;\npublic class Peer {}\n",
      "z/Global.cs": "public class Loose {}\n",
      "w/Child.cs": "namespace App.Api.Deep;\npublic class Child {}\n",
      "A.cs": "namespace App.Api;\nclass A { Root r; Peer p; Loose l; Child c; }\n",
    };
    expect(await imports(files)).toEqual([
      "A.cs imports x/Root.cs",
      "A.cs imports y/Peer.cs",
      "A.cs imports z/Global.cs",
    ]);
  });

  it("un nombre con parte del namespace se busca desde el propio", async () => {
    const files = {
      "M.cs": user,
      "A.cs": "namespace App.Api;\nclass A { Models.User u; }\n",
      "B.cs": "namespace Other;\nclass B { global::App.Models.User u; }\n",
    };
    expect(await imports(files)).toEqual(["A.cs imports M.cs", "B.cs imports M.cs"]);
  });

  it("using dentro del namespace, igual que fuera", async () => {
    const files = {
      "M.cs": user,
      "A.cs": "namespace App.Api\n{\n  using Models;\n  class A { User u; }\n}\n",
    };
    expect(await imports(files)).toEqual(["A.cs imports M.cs"]);
  });

  it("un parámetro de tipo no es la clase que se llama igual", async () => {
    const files = {
      "T.cs": "public class T {}\n",
      "A.cs": "class A<T> { T item; T Get<U>(U u) => default; }\n",
    };
    expect(await imports(files)).toEqual([]);
  });

  it("un tipo anidado tapa al de fuera", async () => {
    const files = {
      "K.cs": "public class Kind {}\n",
      "A.cs": "class A { class Kind {} Kind k; }\n",
    };
    expect(await imports(files)).toEqual([]);
  });
});

describe("externos (R4)", () => {
  const csproj = `<Project><ItemGroup>
    <!-- <PackageReference Include="Newtonsoft.Json.Linq" /> -->
    <PackageReference Include="Newtonsoft.Json" Version="13" />
    <PackageReference Include="Newtonsoft" />
  </ItemGroup></Project>`;

  it("System sin paquete, el resto con el comienzo más largo, y sin avisos", async () => {
    const files = {
      "App.csproj": csproj,
      "A.cs": "using System.Text;\nusing Newtonsoft.Json.Linq;\nusing Unknown.Thing;\nclass A {}\n",
    };
    expect(await imports(files)).toEqual([
      "A.cs imports <System.Text null>",
      "A.cs imports <Newtonsoft.Json Newtonsoft.Json>",
      "A.cs imports <Unknown.Thing null>",
    ]);
  });

  it("un comienzo tiene que acabar en un punto", async () => {
    const files = { "App.csproj": csproj, "A.cs": "using NewtonsoftX;\n" };
    expect(await imports(files)).toEqual(["A.cs imports <NewtonsoftX null>"]);
  });

  it("un namespace del proyecto, aunque sea solo de paso, no es externo", async () => {
    const files = { "M.cs": user, "A.cs": "using App;\nusing App.Models;\n" };
    expect(await imports(files)).toEqual([]);
  });
});

describe("el mismo nombre en dos namespaces (R5)", () => {
  const two = {
    "a.cs": "namespace A;\npublic class Item {}\n",
    "b.cs": "namespace B;\npublic class Item {}\n",
  };

  it("abiertos los dos, ambiguous", async () => {
    const files = { ...two, "c.cs": "using A;\nusing B;\nclass C { Item i; }\n" };
    expect(await imports(files)).toEqual(["c.cs imports a.cs|b.cs ambiguous"]);
  });

  it("manda el más cercano", async () => {
    const files = { ...two, "c.cs": "using B;\nnamespace A.Sub;\nclass C { Item i; }\n" };
    expect(await imports(files)).toEqual(["c.cs imports a.cs"]);
  });

  it("mismo namespace en dos proyectos: el del propio", async () => {
    const files = {
      "One/One.csproj": "<Project/>",
      "One/Item.cs": "namespace Shared;\npublic class Item {}\n",
      "One/A.cs": "namespace Shared;\nclass A { Item i; }\n",
      "Two/Two.csproj": "<Project/>",
      "Two/Item.cs": "namespace Shared;\npublic class Item {}\n",
    };
    expect(await imports(files)).toEqual(["One/A.cs imports One/Item.cs"]);
  });
});
