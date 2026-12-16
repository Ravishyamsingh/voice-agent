import { describe, expect, it } from "vitest";
import { analyzeKnowledgeDocument, extractDocumentText } from "../src/services/knowledge";
import type { LlmClient } from "../src/services/llm";

describe("knowledge documents", () => {
  it("extracts quoted CSV menu rows without Gemini", async () => {
    const csv = [
      "name,description,price,unit,category,available quantity",
      'Paneer Tikka,"Smoked cottage cheese, mildly spiced",250,plate,Starters,12',
      "Masala Chai,House tea,80,cup,Beverages,30",
    ].join("\n");
    const text = extractDocumentText({
      fileName: "menu.csv",
      bytes: new TextEncoder().encode(csv),
    });

    const analysis = await analyzeKnowledgeDocument({
      fileName: "menu.csv",
      text,
      llm: null,
    });

    expect(analysis.source).toBe("document");
    expect(analysis.profile.vertical).toBe("restaurant");
    expect(analysis.profile.menuItems).toEqual([
      {
        name: "Paneer Tikka",
        description: "Smoked cottage cheese, mildly spiced",
        priceCents: 25000,
        availableQuantity: 12,
        unit: "plate",
        category: "Starters",
      },
      {
        name: "Masala Chai",
        description: "House tea",
        priceCents: 8000,
        availableQuantity: 30,
        unit: "cup",
        category: "Beverages",
      },
    ]);

    const minimal = await analyzeKnowledgeDocument({
      fileName: "minimal.csv",
      text: extractDocumentText({
        fileName: "minimal.csv",
        bytes: new TextEncoder().encode("name,price\nSamosa,50"),
      }),
      llm: null,
    });
    expect(minimal.profile.menuItems[0]).toMatchObject({
      name: "Samosa",
      priceCents: 5000,
      description: "",
      category: "Menu",
    });
  });

  it("rejects unsupported and empty documents", () => {
    expect(() =>
      extractDocumentText({
        fileName: "menu.pdf",
        bytes: new TextEncoder().encode("A menu document"),
      }),
    ).toThrow("Upload a .txt, .md, .csv, or .docx knowledge base.");

    expect(() =>
      extractDocumentText({
        fileName: "empty.txt",
        bytes: new TextEncoder().encode("too short"),
      }),
    ).toThrow("did not contain enough text");
  });

  it("rejects documents over 12,000 characters instead of truncating them", () => {
    expect(() =>
      extractDocumentText({
        fileName: "large.txt",
        bytes: new TextEncoder().encode("a".repeat(12001)),
      }),
    ).toThrow("Please upload a document with 12,000 characters or less.");

    const boundary = extractDocumentText({
      fileName: "boundary.txt",
      bytes: new TextEncoder().encode("a".repeat(12000)),
    });
    expect(boundary).toHaveLength(12000);
  });

  it("stops analysis before Gemini when text is over 12,000 characters", async () => {
    let calls = 0;
    const llm: LlmClient = {
      complete: async () => {
        calls += 1;
        return { content: null, toolCalls: [] };
      },
      generateJson: async () => {
        calls += 1;
        return "{}";
      },
    };

    await expect(
      analyzeKnowledgeDocument({
        fileName: "large.txt",
        text: "a".repeat(12001),
        llm,
      }),
    ).rejects.toThrow("Please upload a document with 12,000 characters or less.");
    expect(calls).toBe(0);

    const boundary = await analyzeKnowledgeDocument({
      fileName: "boundary.txt",
      text: "a".repeat(12000),
      llm: null,
    });
    expect(boundary.characterCount).toBe(12000);
  });
});
