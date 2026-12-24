import { Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";

@Controller("cats")
export class CatsController {
  private readonly cats = new Map<string, string>();

  @Get()
  findAll() {
    return [...this.cats.values()];
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.cats.get(id);
  }

  @Post()
  @UseGuards()
  create() {}

  @Delete([":id", "by-name/:name"])
  remove() {}

  count() {
    return this.cats.size;
  }
}
