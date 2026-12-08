import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/ai/parseCsv";

describe("parseCsv", () => {
  it("handles quotes, commas and line breaks inside a cell", () => {
    expect(parseCsv('Name,Amount\r\n"Doe, ""Sam""\nJr",5.00\r\nLee,\r\n')).toEqual([["Name", "Amount"], ['Doe, "Sam"\nJr', "5.00"], ["Lee", ""]]);
  });
});
