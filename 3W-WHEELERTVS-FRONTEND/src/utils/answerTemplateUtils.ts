import type { Question, FollowUpQuestion } from "../types";
import * as XLSX from "xlsx-js-style";
import JSZip from "jszip";
import * as ExcelJSNS from "exceljs";
import type * as ExcelJSTypes from "exceljs";
import { apiClient } from "../api/client";

const ExcelJS: typeof ExcelJSTypes =
  (ExcelJSNS as any)?.Workbook
    ? (ExcelJSNS as any)
    : (ExcelJSNS as any)?.default?.Workbook
      ? (ExcelJSNS as any).default
      : (window as any).ExcelJS;

const { utils, write } = XLSX;

// Define Section locally since it's not exported
type Section = {
  id: string;
  title: string;
  description?: string;
  questions: FollowUpQuestion[];
};

export interface ParsedAnswers {
  [questionId: string]: unknown;
}

/**
 * Injects OpenXML definedNames into xl/workbook.xml and dataValidations into xl/worksheets/sheet1.xml
 * so native Excel dropdown lists function seamlessly across Excel, Sheets, and Calc.
 */
async function injectDataValidationsIntoZip(
  zip: JSZip,
  validations: Array<{
    colIdx: number;
    definedName: string;
    startRow?: number;
    endRow?: number;
  }>,
  definedNames: Array<{
    name: string;
    sheetName: string;
    colLetter: string;
    startRow: number;
    endRow: number;
  }>
) {
  // 1. Add definedNames into xl/workbook.xml
  let wbXml = await zip.file("xl/workbook.xml")?.async("text");
  if (wbXml && definedNames.length > 0) {
    const definedNamesInner = definedNames
      .map(
        (dn) =>
          `<definedName name="${dn.name}">${dn.sheetName}!$${dn.colLetter}$${dn.startRow}:$${dn.colLetter}$${dn.endRow}</definedName>`
      )
      .join("");

    if (wbXml.includes("<definedNames>")) {
      wbXml = wbXml.replace("</definedNames>", `${definedNamesInner}</definedNames>`);
    } else {
      wbXml = wbXml.replace("</sheets>", `</sheets><definedNames>${definedNamesInner}</definedNames>`);
    }
    zip.file("xl/workbook.xml", wbXml);
  }

  // 2. Add dataValidations into xl/worksheets/sheet1.xml
  let sheet1Xml = await zip.file("xl/worksheets/sheet1.xml")?.async("text");
  if (sheet1Xml && validations.length > 0) {
    const dvItems = validations.map((v) => {
      const colLetter = XLSX.utils.encode_col(v.colIdx);
      const startR = v.startRow || 3;
      const endR = v.endRow || 5000;
      return `<dataValidation sqref="${colLetter}${startR}:${colLetter}${endR}" allowBlank="1" type="list"><formula1>${v.definedName}</formula1></dataValidation>`;
    });

    const dataValidationsXml = `<dataValidations count="${dvItems.length}">${dvItems.join("")}</dataValidations>`;
    let insertPos = sheet1Xml.indexOf("<ignoredErrors");
    if (insertPos === -1) insertPos = sheet1Xml.indexOf("<pageMargins");
    if (insertPos === -1) insertPos = sheet1Xml.indexOf("</worksheet>");

    sheet1Xml = sheet1Xml.slice(0, insertPos) + dataValidationsXml + sheet1Xml.slice(insertPos);
    zip.file("xl/worksheets/sheet1.xml", sheet1Xml);
  }
}

export function convertGoogleDriveLink(url: string): string {
  if (!url || typeof url !== "string") {
    return url;
  }

  const trimmed = url.trim();

  const fileIdMatch = trimmed.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (fileIdMatch && fileIdMatch[1]) {
    const fileId = fileIdMatch[1];
    return `https://drive.google.com/uc?export=view&id=${fileId}`;
  }

  return trimmed;
}

export function isImageUrl(url: string): boolean {
  if (!url || typeof url !== "string") {
    return false;
  }

  const trimmed = url.trim().toLowerCase();

  // Data URLs for images
  if (trimmed.startsWith("data:image/")) {
    return true;
  }

  // Blob URLs
  if (trimmed.startsWith("blob:")) {
    return true;
  }

  const imageExtensions = [
    ".jpg",
    ".jpeg",
    ".png",
    ".gif",
    ".webp",
    ".bmp",
    ".svg",
    ".tiff",
    ".jfif",
    ".ico",
    ".heic",
    ".avif",
  ];

  // Strip query string and hash before checking extensions
  const cleanPath = trimmed.split("?")[0].split("#")[0];
  if (imageExtensions.some((ext) => cleanPath.endsWith(ext) || trimmed.includes(ext))) {
    return true;
  }

  // Backend file upload endpoints, S3, Cloudinary, CDN, Google Drive
  if (
    trimmed.includes("/api/files/") ||
    trimmed.includes("/api/files/download/") ||
    trimmed.includes("/files/") ||
    trimmed.includes("/uploads/") ||
    trimmed.includes("/images/") ||
    trimmed.includes("focus_forms/response_images/") ||
    trimmed.includes("drive.google.com") ||
    trimmed.includes("googleusercontent.com") ||
    trimmed.includes("imgur.com") ||
    trimmed.includes("cloudinary.com") ||
    trimmed.includes("res.cloudinary.com") ||
    trimmed.includes("s3.amazonaws.com") ||
    trimmed.includes("cdn.") ||
    trimmed.includes("cloudfront.net")
  ) {
    return true;
  }

  return false;
}

export function isGoogleDriveUrl(url: string): boolean {
  if (!url || typeof url !== "string") {
    return false;
  }
  return url.trim().toLowerCase().includes("drive.google.com");
}

export function isCloudinaryUrl(url: string): boolean {
  if (!url || typeof url !== "string") {
    return false;
  }
  return (
    url.trim().toLowerCase().includes("cloudinary.com") ||
    url.trim().toLowerCase().includes("res.cloudinary.com")
  );
}

function parseNumber(value: unknown) {
  if (value === "" || value === null || value === undefined) {
    return undefined;
  }
  if (typeof value === "number") {
    return Number.isNaN(value) ? undefined : value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }
    const normalized = trimmed.endsWith("%")
      ? trimmed.slice(0, -1).trim()
      : trimmed;
    const parsed = Number(normalized);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  const parsed = Number(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function collectNestedFollowUpQuestions(
  questions: FollowUpQuestion[],
  result: FollowUpQuestion[] = []
): FollowUpQuestion[] {
  if (!questions) return result;
  for (const q of questions) {
    if (q.followUpQuestions && q.followUpQuestions.length > 0) {
      q.followUpQuestions.forEach((fu) => {
        result.push(fu);
        if (fu.followUpQuestions && fu.followUpQuestions.length > 0) {
          collectNestedFollowUpQuestions(fu.followUpQuestions, result);
        }
      });
    }
  }
  return result;
}

function collectZoneQuestions(
  questions: FollowUpQuestion[],
  result: FollowUpQuestion[] = []
): FollowUpQuestion[] {
  if (!questions) return result;
  for (const q of questions) {
    if (q.type === "zone-in" || q.type === "zone-out") {
      result.push(q);
    }
    if (q.followUpQuestions && q.followUpQuestions.length > 0) {
      collectZoneQuestions(q.followUpQuestions, result);
    }
  }
  return result;
}

export async function generateFollowUpAnswerTemplate(
  form: Question,
  inspectors?: any[],
  tenantName?: string
) {
  console.log("🔄 Generating follow-up only answer template...");

  const inspectorNames = inspectors
    ? Array.from(
        new Set(
          inspectors
            .map((i) => {
              if (typeof i === "string") return i.trim();
              const full = `${i.firstName || ""} ${i.lastName || ""}`.trim();
              return i.name || full || i.username || i.email || "";
            })
            .filter((n) => Boolean(n) && n !== "Excel Import" && n !== "Anonymous")
        )
      ).sort()
    : [];

  const resolvedTenantName =
    tenantName ||
    (form as any).tenantId?.name ||
    (form as any).tenantName ||
    "Tenant";

  if (!form.sections || form.sections.length === 0) {
    throw new Error("Form has no sections or questions");
  }

  // Collect ALL questions from sections
  const allQuestions: FollowUpQuestion[] = [];
  form.sections.forEach((section) => {
    if (section.questions) {
      allQuestions.push(...section.questions);
    }
  });

  console.log(`📋 Total questions found: ${allQuestions.length}`);
  console.log("📋 All questions:", allQuestions.map(q => ({
    id: q.id,
    text: q.text,
    type: q.type,
    parentQuestionId: q.parentQuestionId,
    isFollowUp: q.isFollowUp
  })));

  // STRATEGY 1: Look for nested follow-ups (in followUpQuestions arrays)
  const nestedFollowUps: FollowUpQuestion[] = [];
  allQuestions.forEach((q) => {
    if (q.followUpQuestions && q.followUpQuestions.length > 0) {
      nestedFollowUps.push(...q.followUpQuestions);
    }
  });

  console.log(`📋 Found ${nestedFollowUps.length} nested follow-up questions`);

  // STRATEGY 2: Look for questions with parentQuestionId
  const questionsWithParent = allQuestions.filter((q) => {
    return q.parentQuestionId &&
      q.parentQuestionId !== "" &&
      q.parentQuestionId !== null &&
      q.parentQuestionId !== "null" &&
      q.parentQuestionId !== "undefined";
  });

  console.log(`📋 Found ${questionsWithParent.length} questions with parentQuestionId`);

  // STRATEGY 3: Look for Zone In/Out questions
  const zoneQuestions = allQuestions.filter((q) =>
    q.type === "zone-in" || q.type === "zone-out"
  );

  console.log(`📋 Found ${zoneQuestions.length} Zone In/Out questions`);

  // STRATEGY 4: Look for questions with "follow-up" in the text (your case)
  const textBasedFollowUps = allQuestions.filter((q) => {
    if (!q.text) return false;
    const text = q.text.toLowerCase();
    return text.includes("follow-up") ||
      text.includes("follow up") ||
      text.includes("conditional") ||
      text.includes("if you answered") ||
      text.includes("depends on");
  });

  console.log(`📋 Found ${textBasedFollowUps.length} questions with follow-up in text`);

  // Combine all follow-up questions from all strategies
  const followUpMap = new Map<string, FollowUpQuestion>();

  // Add nested follow-ups
  nestedFollowUps.forEach((q) => {
    followUpMap.set(q.id, q);
  });

  // Add questions with parentQuestionId
  questionsWithParent.forEach((q) => {
    followUpMap.set(q.id, q);
  });

  // Add zone questions
  zoneQuestions.forEach((q) => {
    followUpMap.set(q.id, q);
  });

  // Add text-based follow-ups
  textBasedFollowUps.forEach((q) => {
    followUpMap.set(q.id, q);
  });

  const followUpQuestions = Array.from(followUpMap.values());

  console.log(
    `📋 Total follow-up questions found: ${followUpQuestions.length}`
  );

  // If still no follow-ups, try using the question type pattern
  if (followUpQuestions.length === 0) {
    // Check if there are questions that are NOT the main question
    // This is a last resort - assume the first question is main, rest are follow-ups
    if (allQuestions.length > 1) {
      console.warn("⚠️ No follow-up flags found. Assuming first question is main, rest are follow-ups.");
      // Skip the first question, take all others as follow-ups
      const assumedFollowUps = allQuestions.slice(1);
      assumedFollowUps.forEach((q) => {
        followUpMap.set(q.id, q);
      });
    }
  }

  const finalFollowUpQuestions = Array.from(followUpMap.values());

  if (finalFollowUpQuestions.length === 0) {
    // If still no follow-ups, show detailed error
    console.error("❌ No follow-up questions found. Available questions:",
      allQuestions.map(q => ({
        id: q.id,
        text: q.text,
        type: q.type,
        parentQuestionId: q.parentQuestionId,
        isFollowUp: q.isFollowUp,
        hasFollowUps: q.followUpQuestions?.length || 0
      }))
    );

    throw new Error(
      "No follow-up questions found in this form.\n" +
      "Available questions: " + allQuestions.map(q => `"${q.text}"`).join(", ")
    );
  }

  // Build columns (rest of the function remains the same)
  const columns: {
    label: string;
    id: string;
    type?: string;
    options?: string[];
    required?: boolean;
  }[] = [];

  columns.push({
    label: "Submitted Date *",
    id: "submittedAt",
    type: "date",
    required: true,
  });

  columns.push({
    label: "Users",
    id: "submitterName",
    type: "select",
    options: inspectorNames,
    required: false,
  });

  let chassisOptions: string[] = [];
  if (form.chassisNumbers && form.chassisNumbers.length > 0) {
    chassisOptions = form.chassisNumbers.map((cn: any) =>
      typeof cn === "string" ? cn : cn.chassisNumber
    );
    columns.push({
      label: "Selected Chassis",
      id: "chassis_number",
      type: "select",
      options: chassisOptions,
      required: false,
    });
  } else {
    // Follow-up template must always have a Selected Chassis column so follow-ups can link to parents
    columns.push({
      label: "Selected Chassis",
      id: "chassis_number",
      type: "text",
      required: false,
    });
  }

  finalFollowUpQuestions.forEach((q) => {
    let headerText = q.text || `Untitled Question (ID: ${q.id})`;

    columns.push({
      label: headerText,
      id: q.id,
      type: q.type,
      options: q.options,
      required: q.required,
    });

    if (q.type === "zone-in" || q.type === "zone-out") {
      columns.push({
        label: `${headerText} - Remark`,
        id: `${q.id}__remark`,
        type: "paragraph",
        required: false,
      });
      columns.push({
        label: `${headerText} - Evidence Photo`,
        id: `${q.id}__evidence`,
        type: "image",
        required: q.required,
      });
    }
  });

  const visibleHeader = columns.map((col) => col.label);
  const idHeader = columns.map((col) => col.id);
  const data: (string | number)[][] = [visibleHeader, idHeader];

  const numExampleRows = 3;
  for (let i = 0; i < numExampleRows; i++) {
    data.push(new Array(visibleHeader.length).fill(""));
  }

  const worksheet = utils.aoa_to_sheet(data);
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, worksheet, "Follow-up Responses");

  // Create Lookups worksheet with Tenant info and dropdown source lists
  const maxLookupRows = Math.max(1, inspectorNames.length, chassisOptions.length);
  const lookupData: any[][] = [
    ["Tenant", `Inspectors (${resolvedTenantName})`, "Chassis Numbers"]
  ];
  for (let i = 0; i < maxLookupRows; i++) {
    lookupData.push([
      i === 0 ? resolvedTenantName : "",
      inspectorNames[i] || "",
      chassisOptions[i] || ""
    ]);
  }
  const lookupWs = utils.aoa_to_sheet(lookupData);
  lookupWs["!cols"] = [{ wch: 25 }, { wch: 35 }, { wch: 25 }];
  utils.book_append_sheet(workbook, lookupWs, "Lookups");

  const headerStyle = {
    font: { bold: true, color: { rgb: "FFFFFF" }, sz: 12 },
    fill: { fgColor: { rgb: "1D4ED8" } },
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: {
      top: { style: "thin", color: { rgb: "000000" } },
      bottom: { style: "thin", color: { rgb: "000000" } },
      left: { style: "thin", color: { rgb: "000000" } },
      right: { style: "thin", color: { rgb: "000000" } },
    },
  };

  const idHeaderStyle = {
    font: { color: { rgb: "EBF1FC" } },
    fill: { fgColor: { rgb: "EBF1FC" } },
  };

  visibleHeader.forEach((_, c) => {
    const cellRef = utils.encode_cell({ r: 0, c });
    if (!worksheet[cellRef]) worksheet[cellRef] = { t: "s", v: "" };
    worksheet[cellRef].s = headerStyle;
  });

  idHeader.forEach((_, c) => {
    const cellRef = utils.encode_cell({ r: 1, c });
    if (!worksheet[cellRef]) worksheet[cellRef] = { t: "s", v: "" };
    worksheet[cellRef].s = idHeaderStyle;
  });

  columns.forEach((col, index) => {
    const cellRef = utils.encode_cell({ r: 0, c: index });
    const commentLines: string[] = [];
    if (col.id === "submitterName") {
      commentLines.push("Type: select (Inspector Dropdown)");
      if (resolvedTenantName) {
        commentLines.push(`Tenant: ${resolvedTenantName}`);
      }
      if (col.options && col.options.length > 0) {
        commentLines.push(`Available Inspectors for ${resolvedTenantName}:`);
        col.options.forEach((name) => {
          commentLines.push(`- ${name}`);
        });
      } else {
        commentLines.push("No inspectors registered yet.");
      }
    } else {
      if (col.type) {
        commentLines.push(`Type: ${col.type}`);
        if (col.type === "date" || col.id === "submittedAt") {
          commentLines.push("Format: DD/MM/YYYY (e.g. 24/09/2026)");
        }
      }
      if (col.options && col.options.length > 0) {
        commentLines.push(`Options: ${col.options.join(", ")}`);
      }
    }
    if (col.required) {
      commentLines.push("Required: YES");
    }

    if (worksheet[cellRef] && commentLines.length > 0) {
      worksheet[cellRef].c = [{ a: "System", t: commentLines.join("\n") }];
    }
  });

  // Identify all date columns for DD/MM/YYYY formatting
  const dateColIndices = columns
    .map((col, idx) => (col.type === "date" || col.id === "submittedAt" ? idx : -1))
    .filter((idx) => idx !== -1);

  const maxRowsToFormat = Math.max(data.length, 200);
  for (let r = 2; r < maxRowsToFormat; r++) {
    const isEven = r % 2 === 0;
    const rowStyle = {
      fill: { fgColor: { rgb: isEven ? "FFFFFF" : "F3F4F6" } },
      border: {
        top: { style: "thin", color: { rgb: "E5E7EB" } },
        bottom: { style: "thin", color: { rgb: "E5E7EB" } },
        left: { style: "thin", color: { rgb: "E5E7EB" } },
        right: { style: "thin", color: { rgb: "E5E7EB" } },
      },
    };
    for (let c = 0; c < visibleHeader.length; c++) {
      const cellRef = utils.encode_cell({ r, c });
      const isDateCol = dateColIndices.includes(c);
      if (!worksheet[cellRef]) {
        if (r < data.length || isDateCol) {
          worksheet[cellRef] = { t: "s", v: "" };
        }
      }
      if (worksheet[cellRef]) {
        if (isDateCol) {
          worksheet[cellRef].z = "dd/mm/yyyy";
          worksheet[cellRef].s = {
            ...rowStyle,
            numFmt: "dd/mm/yyyy",
          };
        } else {
          worksheet[cellRef].s = rowStyle;
        }
      }
    }
  }

  const colWidths = visibleHeader.map((header) => ({
    wch: header.length > 20 ? 30 : 20,
  }));
  worksheet["!cols"] = colWidths;
  worksheet["!rows"] = [
    { hpx: 40 },
    { hpx: 0 },
  ];

  worksheet["!freeze"] = {
    xSplit: 0,
    ySplit: 2,
    topLeftCell: "A3",
    activePane: "bottomRight",
  };

  const fileName = `${(form.title || "form")
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase()
    }-followup-template.xlsx`;

  const excelBuffer = write(workbook, { bookType: "xlsx", type: "array" });

  try {
    const zip = await JSZip.loadAsync(excelBuffer);
    const vmlFileKey = Object.keys(zip.files).find((name) =>
      name.includes("vmlDrawing")
    );
    if (vmlFileKey) {
      let vmlContent = await zip.file(vmlFileKey)!.async("string");

      vmlContent = vmlContent.replace(
        /<x:Anchor>(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)<\/x:Anchor>/g,
        (match, col1, o1, r1, o2, col2, o3, r2, o4) => {
          const c1 = parseInt(col1, 10);
          const c2 = parseInt(col2, 10);
          return `<x:Anchor>${c1 - 1},${o1},${r1},${o2},${c2 - 1},${o3},${r2},${o4}</x:Anchor>`;
        }
      );

      zip.file(vmlFileKey, vmlContent);
    }

    // Inject native Excel Data Validation dropdown for Inspector list (scoped by tenant) and Chassis list
    const userColIdx = columns.findIndex((c) => c.id === "submitterName");
    const chassisColIdx = columns.findIndex((c) => c.id === "chassis_number");

    const validations: Array<{ colIdx: number; definedName: string }> = [];
    const definedNames: Array<{
      name: string;
      sheetName: string;
      colLetter: string;
      startRow: number;
      endRow: number;
    }> = [];

    if (inspectorNames.length > 0 && userColIdx !== -1) {
      definedNames.push({
        name: "InspectorList",
        sheetName: "Lookups",
        colLetter: "B",
        startRow: 2,
        endRow: inspectorNames.length + 1,
      });
      validations.push({
        colIdx: userColIdx,
        definedName: "InspectorList",
      });
    }

    if (chassisOptions.length > 0 && chassisColIdx !== -1) {
      definedNames.push({
        name: "ChassisList",
        sheetName: "Lookups",
        colLetter: "C",
        startRow: 2,
        endRow: chassisOptions.length + 1,
      });
      validations.push({
        colIdx: chassisColIdx,
        definedName: "ChassisList",
      });
    }

    await injectDataValidationsIntoZip(zip, validations, definedNames);

    const finalBlob = await zip.generateAsync({ type: "blob" });

    const url = window.URL.createObjectURL(finalBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);

    console.log(`✅ Follow-up template saved as: ${fileName}`);
  } catch (err) {
    console.error(
      "Error post-processing VML comments, falling back to standard write:",
      err
    );
    XLSX.writeFile(workbook, fileName);
  }
  return fileName;
}
export async function generateAnswerTemplate(
  form: Question,
  inspectors?: any[],
  tenantName?: string
) {
  console.log("🔄 Generating new row-based answer template...");

  const inspectorNames = inspectors
    ? Array.from(
        new Set(
          inspectors
            .map((i) => {
              if (typeof i === "string") return i.trim();
              const full = `${i.firstName || ""} ${i.lastName || ""}`.trim();
              return i.name || full || i.username || i.email || "";
            })
            .filter((n) => Boolean(n) && n !== "Excel Import" && n !== "Anonymous")
        )
      ).sort()
    : [];

  const resolvedTenantName =
    tenantName ||
    (form as any).tenantId?.name ||
    (form as any).tenantName ||
    "Tenant";

  if (!form.sections || form.sections.length === 0) {
    throw new Error("Form has no sections or questions");
  }

  // DEBUG: Log all questions to see their structure
  console.log("🔍 All questions in form:");
  form.sections.forEach((section) => {
    if (section.questions) {
      section.questions.forEach((q) => {
        console.log(`  - "${q.text}" (ID: ${q.id})`, {
          parentQuestionId: q.parentQuestionId,
          isFollowUp: q.isFollowUp,
          type: q.type,
          condition: q.condition // If there's a condition field
        });
      });
    }
  });

  // 1. Collect ONLY top-level questions (exclude those with parentQuestionId)
  const allQuestions: FollowUpQuestion[] = [];

  form.sections.forEach((section) => {
    if (section.questions) {
      // Filter out questions that have a parentQuestionId (these are follow-ups)
      const topLevelQuestions = section.questions.filter((q) => {
        // Check if this question has a parent (meaning it's a follow-up)
        const hasParent = q.parentQuestionId &&
          q.parentQuestionId !== "" &&
          q.parentQuestionId !== null &&
          q.parentQuestionId !== "null" &&
          q.parentQuestionId !== "undefined";

        const isMarkedFollowUp = q.isFollowUp === true;

        // Also check if the question text indicates it's a conditional follow-up
        const textIndicatesFollowUp = q.text &&
          (q.text.toLowerCase().includes("follow-up") ||
            q.text.toLowerCase().includes("follow up") ||
            q.text.toLowerCase().includes("conditional") ||
            q.text.toLowerCase().includes("if you answered"));

        // If it has a parent OR is marked as follow-up OR text indicates follow-up, exclude it
        return !hasParent && !isMarkedFollowUp && !textIndicatesFollowUp;
      });

      allQuestions.push(...topLevelQuestions);
    }
  });

  console.log(`📋 Found ${allQuestions.length} main questions (excluding follow-ups).`);
  console.log("📋 Main questions:", allQuestions.map(q => q.text));

  // If no main questions found, fallback to using questions without parentQuestionId
  if (allQuestions.length === 0) {
    console.warn("⚠️ No main questions found. Falling back to questions without parentQuestionId.");
    form.sections.forEach((section) => {
      if (section.questions) {
        const fallbackQuestions = section.questions.filter((q) => {
          return !q.parentQuestionId ||
            q.parentQuestionId === "" ||
            q.parentQuestionId === null;
        });
        allQuestions.push(...fallbackQuestions);
      }
    });
  }

  // If STILL no questions found, use all questions as last resort
  if (allQuestions.length === 0) {
    console.warn("⚠️ Still no main questions. Using all questions as fallback.");
    form.sections.forEach((section) => {
      if (section.questions) {
        allQuestions.push(...section.questions);
      }
    });
  }

  // 2. Create Header Rows dynamically
  const columns: {
    label: string;
    id: string;
    type?: string;
    options?: string[];
    required?: boolean;
  }[] = [];

  // Add mandatory Submitted Date column
  columns.push({
    label: "Submitted Date *",
    id: "submittedAt",
    type: "date",
    required: true,
  });

  // Add Users column next to Submitted Date
  columns.push({
    label: "Users",
    id: "submitterName",
    type: "select",
    options: inspectorNames,
    required: false,
  });

  let chassisOptions: string[] = [];
  // Add Selected Chassis column if form has chassis numbers configured
  if (form.chassisNumbers && form.chassisNumbers.length > 0) {
    chassisOptions = form.chassisNumbers.map((cn: any) =>
      typeof cn === "string" ? cn : cn.chassisNumber
    );
    columns.push({
      label: "Selected Chassis",
      id: "chassis_number",
      type: "select",
      options: chassisOptions,
      required: false,
    });
  }

  const headerCounts: { [key: string]: number } = {};

  allQuestions.forEach((q) => {
    let headerText = q.text || `Untitled Question (ID: ${q.id})`;

    if (headerCounts[headerText]) {
      headerCounts[headerText]++;
      headerText = `${headerText} (${headerCounts[headerText]})`;
    } else {
      headerCounts[headerText] = 1;
    }

    columns.push({
      label: headerText,
      id: q.id,
      type: q.type,
      options: q.options,
      required: q.required,
    });

    if (q.type === "zone-in" || q.type === "zone-out") {
      // NOTE: Remark and Evidence Photo columns are explicitly omitted from the Main Form template
      // as requested. They are still available in the Follow-up Template.
    }
  });

  const visibleHeader = columns.map((col) => col.label);
  const idHeader = columns.map((col) => col.id);
  const data: (string | number)[][] = [visibleHeader, idHeader];

  // Add a few example rows
  const numExampleRows = 3;
  for (let i = 0; i < numExampleRows; i++) {
    data.push(new Array(visibleHeader.length).fill(""));
  }

  // 3. Create worksheet and workbook
  const worksheet = utils.aoa_to_sheet(data);
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, worksheet, "Bulk Responses");

  // 3b. Create Lookups worksheet with Tenant info and dropdown source lists
  const maxLookupRows = Math.max(1, inspectorNames.length, chassisOptions.length);
  const lookupData: any[][] = [
    ["Tenant", `Inspectors (${resolvedTenantName})`, "Chassis Numbers"]
  ];
  for (let i = 0; i < maxLookupRows; i++) {
    lookupData.push([
      i === 0 ? resolvedTenantName : "",
      inspectorNames[i] || "",
      chassisOptions[i] || ""
    ]);
  }
  const lookupWs = utils.aoa_to_sheet(lookupData);
  lookupWs["!cols"] = [{ wch: 25 }, { wch: 35 }, { wch: 25 }];
  utils.book_append_sheet(workbook, lookupWs, "Lookups");

  // 4. Style the worksheet and add comments
  const headerStyle = {
    font: { bold: true, color: { rgb: "FFFFFF" }, sz: 12 },
    fill: { fgColor: { rgb: "1D4ED8" } },
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: {
      top: { style: "thin", color: { rgb: "000000" } },
      bottom: { style: "thin", color: { rgb: "000000" } },
      left: { style: "thin", color: { rgb: "000000" } },
      right: { style: "thin", color: { rgb: "000000" } },
    },
  };

  const idHeaderStyle = {
    font: { color: { rgb: "EBF1FC" } },
    fill: { fgColor: { rgb: "EBF1FC" } },
  };

  // Apply styles to header rows
  visibleHeader.forEach((_, c) => {
    const cellRef = utils.encode_cell({ r: 0, c });
    if (!worksheet[cellRef]) worksheet[cellRef] = { t: 's', v: '' };
    worksheet[cellRef].s = headerStyle;
  });

  idHeader.forEach((_, c) => {
    const cellRef = utils.encode_cell({ r: 1, c });
    if (!worksheet[cellRef]) worksheet[cellRef] = { t: 's', v: '' };
    worksheet[cellRef].s = idHeaderStyle;
  });

  // Add comments to headers
  columns.forEach((col, index) => {
    const cellRef = utils.encode_cell({ r: 0, c: index });
    const commentLines: string[] = [];
    if (col.id === "submitterName") {
      commentLines.push("Type: select (Inspector Dropdown)");
      if (resolvedTenantName) {
        commentLines.push(`Tenant: ${resolvedTenantName}`);
      }
      if (col.options && col.options.length > 0) {
        commentLines.push(`Available Inspectors for ${resolvedTenantName}:`);
        col.options.forEach((name) => {
          commentLines.push(`- ${name}`);
        });
      } else {
        commentLines.push("No inspectors registered yet.");
      }
    } else {
      if (col.type) {
        commentLines.push(`Type: ${col.type}`);
        if (col.type === "date" || col.id === "submittedAt") {
          commentLines.push("Format: DD/MM/YYYY (e.g. 24/09/2026)");
        }
      }
      if (col.options && col.options.length > 0) {
        commentLines.push(`Options: ${col.options.join(", ")}`);
      }
    }
    if (col.required) {
      commentLines.push("Required: YES");
    }

    if (worksheet[cellRef] && commentLines.length > 0) {
      worksheet[cellRef].c = [{ a: 'System', t: commentLines.join("\n") }];
    }
  });

  // Identify all date columns for DD/MM/YYYY formatting
  const answerDateColIndices = columns
    .map((col, idx) => (col.type === "date" || col.id === "submittedAt" ? idx : -1))
    .filter((idx) => idx !== -1);

  // Style data rows with alternating colors and enforce DD/MM/YYYY on date columns
  const maxAnswerRowsToFormat = Math.max(data.length, 200);
  for (let r = 2; r < maxAnswerRowsToFormat; r++) {
    const isEven = r % 2 === 0;
    const rowStyle = {
      fill: { fgColor: { rgb: isEven ? "FFFFFF" : "F3F4F6" } },
      border: {
        top: { style: "thin", color: { rgb: "E5E7EB" } },
        bottom: { style: "thin", color: { rgb: "E5E7EB" } },
        left: { style: "thin", color: { rgb: "E5E7EB" } },
        right: { style: "thin", color: { rgb: "E5E7EB" } },
      }
    };
    for (let c = 0; c < visibleHeader.length; c++) {
      const cellRef = utils.encode_cell({ r, c });
      const isDateCol = answerDateColIndices.includes(c);
      if (!worksheet[cellRef]) {
        if (r < data.length || isDateCol) {
          worksheet[cellRef] = { t: 's', v: '' };
        }
      }
      if (worksheet[cellRef]) {
        if (isDateCol) {
          worksheet[cellRef].z = "dd/mm/yyyy";
          worksheet[cellRef].s = {
            ...rowStyle,
            numFmt: "dd/mm/yyyy",
          };
        } else {
          worksheet[cellRef].s = rowStyle;
        }
      }
    }
  }

  // 5. Set column widths and row heights
  const colWidths = visibleHeader.map(header => ({
    wch: header.length > 20 ? 30 : 20
  }));
  worksheet["!cols"] = colWidths;
  worksheet["!rows"] = [
    { hpx: 40 },
    { hpx: 0 },
  ];

  // Freeze the top row
  worksheet["!freeze"] = { xSplit: 0, ySplit: 2, topLeftCell: "A3", activePane: "bottomRight" };

  // 6. Write and download the file
  const fileName = `${(form.title || "form")
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase()}-bulk-response-template.xlsx`;

  // Post-process the generated Excel file
  const excelBuffer = write(workbook, { bookType: "xlsx", type: "array" });

  try {
    const zip = await JSZip.loadAsync(excelBuffer);
    const vmlFileKey = Object.keys(zip.files).find(name => name.includes('vmlDrawing'));
    if (vmlFileKey) {
      let vmlContent = await zip.file(vmlFileKey)!.async("string");

      vmlContent = vmlContent.replace(
        /<x:Anchor>(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)<\/x:Anchor>/g,
        (match, col1, o1, r1, o2, col2, o3, r2, o4) => {
          const c1 = parseInt(col1, 10);
          const c2 = parseInt(col2, 10);
          return `<x:Anchor>${c1 - 1},${o1},${r1},${o2},${c2 - 1},${o3},${r2},${o4}</x:Anchor>`;
        }
      );

      zip.file(vmlFileKey, vmlContent);
    }

    // Inject native Excel Data Validation dropdown for Inspector list (scoped by tenant) and Chassis list
    const userColIdx = columns.findIndex((c) => c.id === "submitterName");
    const chassisColIdx = columns.findIndex((c) => c.id === "chassis_number");

    const validations: Array<{ colIdx: number; definedName: string }> = [];
    const definedNames: Array<{
      name: string;
      sheetName: string;
      colLetter: string;
      startRow: number;
      endRow: number;
    }> = [];

    if (inspectorNames.length > 0 && userColIdx !== -1) {
      definedNames.push({
        name: "InspectorList",
        sheetName: "Lookups",
        colLetter: "B",
        startRow: 2,
        endRow: inspectorNames.length + 1,
      });
      validations.push({
        colIdx: userColIdx,
        definedName: "InspectorList",
      });
    }

    if (chassisOptions.length > 0 && chassisColIdx !== -1) {
      definedNames.push({
        name: "ChassisList",
        sheetName: "Lookups",
        colLetter: "C",
        startRow: 2,
        endRow: chassisOptions.length + 1,
      });
      validations.push({
        colIdx: chassisColIdx,
        definedName: "ChassisList",
      });
    }

    await injectDataValidationsIntoZip(zip, validations, definedNames);

    const finalBlob = await zip.generateAsync({ type: "blob" });

    const url = window.URL.createObjectURL(finalBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);

    console.log(`✅ New template saved as: ${fileName}`);
  } catch (err) {
    console.error("Error post-processing VML comments, falling back to standard write:", err);
    XLSX.writeFile(workbook, fileName);
  }
  return fileName;
}

export function formatToDDMMYYYY(dateInput: any, includeTime = false): string {
  if (!dateInput) return "-";
  let d = parseExcelDate(dateInput) || (dateInput instanceof Date ? dateInput : new Date(dateInput));
  if (isNaN(d.getTime())) return String(dateInput);

  // Auto-correct any Date that has an Excel serial number as its year (e.g. 46364 -> 2026)
  if (d.getFullYear() >= 30000 && d.getFullYear() <= 100000) {
    const corrected = parseExcelDate(d.getFullYear());
    if (corrected && !isNaN(corrected.getTime())) {
      d = corrected;
    }
  }

  // Year format check: sanitize any unrealistic future year (e.g. 2030-2099 corrupted years)
  const currentYear = new Date().getFullYear();
  if (d.getFullYear() > currentYear + 1 && d.getFullYear() < 30000) {
    d.setFullYear(currentYear);
  }

  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  if (includeTime) {
    const hours = String(d.getHours()).padStart(2, "0");
    const mins = String(d.getMinutes()).padStart(2, "0");
    const secs = String(d.getSeconds()).padStart(2, "0");
    return `${day}/${month}/${year} ${hours}:${mins}:${secs}`;
  }
  return `${day}/${month}/${year}`;
}

export function parseExcelDate(value: any): Date | null {
  if (!value && value !== 0) return null;
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    const fullYear = value.getFullYear();
    if (fullYear >= 30000 && fullYear <= 100000) {
      return parseExcelDate(fullYear);
    }
    // If it was read as UTC midnight from Excel, convert to safe midday UTC to prevent timezone boundary flip
    if (value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0) {
      return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate(), 12, 0, 0));
    }
    return value;
  }
  if (typeof value === "number") {
    // Excel epoch starts at 1899-12-30 (25569 days between 1899-12-30 and 1970-01-01)
    const isWholeDay = Math.abs(value - Math.round(value)) < 0.0001;
    const utcMs = Math.round((value - 25569) * 86400 * 1000);
    const date = new Date(utcMs);
    if (!isNaN(date.getTime())) {
      if (isWholeDay) {
        // Safe midday UTC to prevent timezone boundary flipping across IST/UTC
        return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12, 0, 0));
      }
      return date;
    }
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;

    // Check if ISO string with extended 5-6 digit year (e.g. "+046364-12-31" or "+046252...")
    const plusYearMatch = trimmed.match(/^\+0*(\d{5,6})/);
    if (plusYearMatch) {
      const serial = parseInt(plusYearMatch[1], 10);
      if (serial >= 30000 && serial <= 100000) {
        return parseExcelDate(serial);
      }
    }

    // Check if date string formatted with 5-6 digit year (e.g. "01/01/46364" or "12-08-46364")
    const fiveDigitYearMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{5,6})/);
    if (fiveDigitYearMatch) {
      const serial = parseInt(fiveDigitYearMatch[3], 10);
      if (serial >= 30000 && serial <= 100000) {
        return parseExcelDate(serial);
      }
    }

    // Check if numeric string representing an Excel serial number
    const numVal = Number(trimmed);
    if (!isNaN(numVal) && numVal > 30000 && numVal < 100000) {
      return parseExcelDate(numVal);
    }

    // Month names lookup
    const monthNames: Record<string, number> = {
      jan: 0, january: 0,
      feb: 1, february: 1,
      mar: 2, march: 2,
      apr: 3, april: 3,
      may: 4,
      jun: 5, june: 5,
      jul: 6, july: 6,
      aug: 7, august: 7,
      sep: 8, sept: 8, september: 8,
      oct: 9, october: 9,
      nov: 10, november: 10,
      dec: 11, december: 11,
    };

    // 1. DD-MMM-YYYY or DD MMM YYYY (e.g., 25-Sep-2026, 25 Sep 2026, 25 September 2026)
    const dMonYMatch = trimmed.match(
      /^(\d{1,2})[-/.\s]+([a-zA-Z]+)[-/.\s]+(\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\s*(am|pm))?)?$/i
    );
    if (dMonYMatch) {
      const day = parseInt(dMonYMatch[1], 10);
      const mStr = dMonYMatch[2].toLowerCase();
      const month = monthNames[mStr];
      let year = parseInt(dMonYMatch[3], 10);
      if (year < 100) year += year < 50 ? 2000 : 1900;
      const hasTime = Boolean(dMonYMatch[4]);
      let hours = dMonYMatch[4] ? parseInt(dMonYMatch[4], 10) : 0;
      const minutes = dMonYMatch[5] ? parseInt(dMonYMatch[5], 10) : 0;
      const seconds = dMonYMatch[6] ? parseInt(dMonYMatch[6], 10) : 0;
      const ampm = dMonYMatch[7]?.toLowerCase();
      if (ampm === "pm" && hours < 12) hours += 12;
      if (ampm === "am" && hours === 12) hours = 0;

      if (month !== undefined && day >= 1 && day <= 31) {
        if (hasTime) {
          const d = new Date(year, month, day, hours, minutes, seconds);
          if (!isNaN(d.getTime())) return d;
        } else {
          return new Date(Date.UTC(year, month, day, 12, 0, 0));
        }
      }
    }

    // 2. Numeric with separator: DD/MM/YYYY or MM/DD/YYYY (with optional time & am/pm)
    const dmyMatch = trimmed.match(
      /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\s*(am|pm))?)?$/i
    );
    if (dmyMatch) {
      const part1 = parseInt(dmyMatch[1], 10);
      const part2 = parseInt(dmyMatch[2], 10);
      let year = parseInt(dmyMatch[3], 10);
      const currentYear = new Date().getFullYear();
      const currentYearMod = currentYear % 100;
      if (year < 100) {
        year += year <= currentYearMod + 1 ? 2000 : 1900;
      } else if (year >= 100 && year < 1000) {
        year += 2000;
      }
      const hasTime = Boolean(dmyMatch[4]);
      let hours = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 0;
      const minutes = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
      const seconds = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
      const ampm = dmyMatch[7]?.toLowerCase();
      if (ampm === "pm" && hours < 12) hours += 12;
      if (ampm === "am" && hours === 12) hours = 0;

      // If part1 > 12, it must be day (DD/MM/YYYY)
      // If part2 > 12, part2 must be day (MM/DD/YYYY)
      // If both <= 12, prioritize DD/MM/YYYY as requested
      let day = part1;
      let month = part2 - 1;
      if (part1 <= 12 && part2 > 12) {
        day = part2;
        month = part1 - 1;
      }

      if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        if (hasTime) {
          const d = new Date(year, month, day, hours, minutes, seconds);
          if (!isNaN(d.getTime())) return d;
        } else {
          return new Date(Date.UTC(year, month, day, 12, 0, 0));
        }
      }
    }

    // 3. ISO format: YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD (with optional time & am/pm)
    const ymdMatch = trimmed.match(
      /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ ,T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\s*(am|pm))?)?$/i
    );
    if (ymdMatch) {
      const year = parseInt(ymdMatch[1], 10);
      const month = parseInt(ymdMatch[2], 10) - 1;
      const day = parseInt(ymdMatch[3], 10);
      const hasTime = Boolean(ymdMatch[4]);
      let hours = ymdMatch[4] ? parseInt(ymdMatch[4], 10) : 0;
      const minutes = ymdMatch[5] ? parseInt(ymdMatch[5], 10) : 0;
      const seconds = ymdMatch[6] ? parseInt(ymdMatch[6], 10) : 0;
      const ampm = ymdMatch[7]?.toLowerCase();
      if (ampm === "pm" && hours < 12) hours += 12;
      if (ampm === "am" && hours === 12) hours = 0;

      if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        if (hasTime) {
          const d = new Date(year, month, day, hours, minutes, seconds);
          if (!isNaN(d.getTime())) return d;
        } else {
          return new Date(Date.UTC(year, month, day, 12, 0, 0));
        }
      }
    }

    // 4. Support DD/MM or DD-MM (without year, default to current year)
    const dmMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})$/);
    if (dmMatch) {
      const part1 = parseInt(dmMatch[1], 10);
      const part2 = parseInt(dmMatch[2], 10);
      let day = part1;
      let month = part2 - 1;
      if (part1 <= 12 && part2 > 12) {
        day = part2;
        month = part1 - 1;
      }
      const year = new Date().getFullYear();
      if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        return new Date(Date.UTC(year, month, day, 12, 0, 0));
      }
    }

    // 5. Support standalone day number (e.g. "24" or "25", default to current month and year)
    const singleDayMatch = trimmed.match(/^(\d{1,2})$/);
    if (singleDayMatch) {
      const day = parseInt(singleDayMatch[1], 10);
      if (day >= 1 && day <= 31) {
        const now = new Date();
        return new Date(Date.UTC(now.getFullYear(), now.getMonth(), day, 12, 0, 0));
      }
    }

    // 6. Fallback to standard Javascript date parsing
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      // If it parsed to midnight, normalize to midday UTC to avoid day shift
      if (parsed.getUTCHours() === 0 && parsed.getUTCMinutes() === 0 && parsed.getUTCSeconds() === 0) {
        return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 12, 0, 0));
      }
      return parsed;
    }
  }
  return null;
}

// Parses the new row-based answer workbook
function mapHeadersToQuestionIds(
  headers: string[],
  form: Question
): Record<number, string> {
  const colMap: Record<number, string> = {};

  const allQs: any[] = [];
  const collectQs = (questions: any[]) => {
    if (!Array.isArray(questions)) return;
    questions.forEach((q) => {
      allQs.push(q);
      if (Array.isArray(q.followUpQuestions)) {
        collectQs(q.followUpQuestions);
      }
    });
  };

  if (form.sections) {
    form.sections.forEach((s: any) => {
      if (s.questions) collectQs(s.questions);
    });
  }
  if (form.followUpQuestions) {
    collectQs(form.followUpQuestions);
  }

  const normalize = (str: string) =>
    String(str || "")
      .toLowerCase()
      .replace(/^q\d+(\.\d+)*:\s*/i, "")
      .replace(/^fq\d+:\s*/i, "")
      .replace(/\s*\*$/, "")
      .replace(/[^a-z0-9]/g, "")
      .trim();

  headers.forEach((h, colIndex) => {
    if (!h) return;
    const cleanH = String(h).trim();
    const lowerH = cleanH.toLowerCase();

    if (
      lowerH === "submittedat" ||
      lowerH === "createdat" ||
      lowerH.includes("timestamp") ||
      lowerH.includes("submitted date") ||
      lowerH.includes("submission date") ||
      lowerH.includes("inspection date") ||
      lowerH.includes("inspect date") ||
      lowerH.includes("created at") ||
      lowerH.includes("creation date") ||
      lowerH.includes("date / time") ||
      lowerH.includes("date/time") ||
      lowerH === "date" ||
      lowerH === "time" ||
      lowerH.endsWith(" date") ||
      lowerH.startsWith("date ")
    ) {
      colMap[colIndex] = "submittedAt";
      return;
    }
    if (
      lowerH === "submittername" ||
      lowerH.includes("submitted by") ||
      lowerH.includes("inspector")
    ) {
      colMap[colIndex] = "submitterName";
      return;
    }
    if (lowerH === "submitteremail" || lowerH.includes("email")) {
      colMap[colIndex] = "submitterEmail";
      return;
    }
    if (
      lowerH === "status" ||
      lowerH === "inspection status" ||
      lowerH === "review status"
    ) {
      colMap[colIndex] = "status";
      return;
    }
    if (
      lowerH === "dispatched" ||
      lowerH === "isdispatched" ||
      lowerH === "dispatch status"
    ) {
      colMap[colIndex] = "isDispatched";
      return;
    }
    if (
      lowerH === "dispatched at" ||
      lowerH === "dispatchedat" ||
      lowerH === "dispatch date" ||
      lowerH === "dispatched date" ||
      lowerH === "dispatched time"
    ) {
      colMap[colIndex] = "dispatchedAt";
      return;
    }
    if (
      lowerH === "chassis_number" ||
      lowerH === "chassis number" ||
      lowerH.includes("chassis")
    ) {
      colMap[colIndex] = "chassis_number";
      return;
    }

    const suffixMatch = cleanH.match(/^(.+?)(?:\s*-\s*evidence(?:\s*photo)?|__evidence|\s*-\s*remark|__remark)$/i);
    if (suffixMatch) {
      const baseH = suffixMatch[1].trim();
      const isEvidenceSuffix = /evidence/i.test(cleanH.slice(baseH.length));
      const normBase = normalize(baseH);
      const matchedQ = allQs.find((q) => {
        const qId = q.id || (q as any)._id;
        const qText = q.text || q.label || "";
        return (
          qId === baseH ||
          normalize(qId) === normBase ||
          normalize(qText) === normBase ||
          (normBase && normBase.includes(normalize(qText))) ||
          (normalize(qText).length > 3 && normBase.startsWith(normalize(qText)))
        );
      });
      if (matchedQ) {
        const qId = matchedQ.id || (matchedQ as any)._id;
        colMap[colIndex] = isEvidenceSuffix ? `${qId}__evidence` : `${qId}__remark`;
        return;
      }
    }

    const exactQ = allQs.find(
      (q) => q.id === cleanH || (q as any)._id === cleanH
    );
    if (exactQ) {
      colMap[colIndex] = exactQ.id || (exactQ as any)._id;
      return;
    }

    const normH = normalize(cleanH);
    if (normH) {
      const matchQ = allQs.find((q) => {
        const qId = q.id || (q as any)._id;
        const qText = q.text || q.label || "";
        return (
          normalize(qId) === normH ||
          normalize(qText) === normH ||
          normH.includes(normalize(qText)) ||
          (normalize(qText).length > 3 && normH.startsWith(normalize(qText)))
        );
      });
      if (matchQ) {
        colMap[colIndex] = matchQ.id || (matchQ as any)._id;
        return;
      }
    }

    colMap[colIndex] = cleanH;
  });

  return colMap;
}

// Parses the new row-based answer workbook (supports both import templates & exported response excel files)
export async function parseAnswerWorkbook(
  file: File,
  form: Question, // Keep form for potential future validation
  onProgress?: (current: number, total: number, message: string) => void,
): Promise<any[]> {
  console.log("🔄 Parsing row-based answer workbook (supporting both import templates and exported files)...");

  const { read, utils } = await import("xlsx");
  const buffer = await file.arrayBuffer();
  const workbook = read(buffer, { type: "array", cellDates: true, dateNF: "dd/mm/yyyy" });

  const worksheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!worksheet) {
    throw new Error("Workbook has no sheets");
  }

  // Convert sheet to JSON array of arrays, starting from the top
  const rawData = utils.sheet_to_json<Array<any>>(worksheet, {
    header: 1,
    defval: "",
  });

  if (!rawData || rawData.length < 2) {
    throw new Error("Template is invalid or has no data rows.");
  }

  const row0 = (rawData[0] || []).map(String);
  const row1 = (rawData[1] || []).map(String);

  // Check if Row 1 contains system IDs / question IDs (standard 2-row header template format)
  const isTemplateFormat =
    rawData.length >= 3 &&
    row1.some(
      (cell) =>
        cell === "submittedAt" ||
        cell === "submitterName" ||
        cell === "chassis_number" ||
        form.sections?.some((s) => s.questions?.some((q) => (q.id || (q as any)._id) === cell)) ||
        form.followUpQuestions?.some((q) => (q.id || (q as any)._id) === cell)
    );

  let colMap: Record<number, string>;
  let dataRows: any[][];
  let headerRowCount: number;

  if (isTemplateFormat) {
    colMap = {};
    row1.forEach((id, colIdx) => {
      if (id) colMap[colIdx] = String(id).trim();
    });
    dataRows = rawData.slice(2);
    headerRowCount = 2;
  } else {
    colMap = mapHeadersToQuestionIds(row0, form);
    dataRows = rawData.slice(1);
    headerRowCount = 1;
  }

  console.log(`📋 Column Mapping:`, colMap);
  console.log(`📊 Found ${dataRows.length} data rows to process.`);

  // Extract any embedded worksheet images via ExcelJS (keyed by "rowIdx:colIdx" 0-based)
  const embeddedImagesByCell = new Map<string, number>();
  let ejWorkbookForImages: any = null;
  if (ExcelJS) {
    try {
      const ejWb = new ExcelJS.Workbook();
      await ejWb.xlsx.load(buffer);
      const ejWs = ejWb.worksheets[0];
      if (ejWs && typeof ejWs.getImages === "function") {
        const imgs = ejWs.getImages();
        if (imgs && imgs.length > 0) {
          ejWorkbookForImages = ejWb;
          imgs.forEach((img: any) => {
            const tl = img?.range?.tl;
            if (!tl) return;
            const r = typeof tl.nativeRow === "number" ? tl.nativeRow : Math.floor(tl.row ?? 0);
            const c = typeof tl.nativeCol === "number" ? tl.nativeCol : Math.floor(tl.col ?? 0);
            const key = `${r}:${c}`;
            if (!embeddedImagesByCell.has(key)) {
              embeddedImagesByCell.set(key, Number(img.imageId));
            }
          });
        }
      }
    } catch (imgErr) {
      console.warn("Could not inspect embedded Excel images:", imgErr);
    }
  }
  const uploadedEmbeddedCache = new Map<number, string>();

  const responses: any[] = [];
  const totalRows = dataRows.length;

  for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
    const row = dataRows[rowIndex];
    onProgress?.(rowIndex, totalRows, `Processing row ${rowIndex + 1}/${totalRows}`);

    // Skip empty rows
    if (!row || row.every((cell) => cell === "" || cell === null || cell === undefined)) {
      continue;
    }

    const excelRowIdx = rowIndex + headerRowCount;

    const singleResponse: {
      answers: { [key: string]: any };
      submittedBy: string;
      submitterContact: { email: string };
      submittedAt?: string;
      parentResponseId?: string;
      status?: string;
      isDispatched?: boolean;
      dispatchedAt?: string;
    } = {
      answers: {},
      submittedBy: "Excel Import",
      submitterContact: { email: "" },
    };

    for (let colIndex = 0; colIndex < row.length; colIndex++) {
      let cellValue = row[colIndex];
      const id = colMap[colIndex];
      if (!id) continue;

      // Check for cell hyperlink target (e.g., if cell text is "View Image" or URL)
      const cellAddr = utils.encode_cell({ r: excelRowIdx, c: colIndex });
      const rawCell = worksheet[cellAddr];
      const hyperlinkTarget = rawCell?.l?.Target ? String(rawCell.l.Target).trim() : "";
      if (hyperlinkTarget && (!cellValue || String(cellValue).trim() === "-" || !String(cellValue).includes("http"))) {
        cellValue = hyperlinkTarget;
      }

      // If cell has an embedded Excel image and no URL yet, upload the embedded image
      const embeddedId = embeddedImagesByCell.get(`${excelRowIdx}:${colIndex}`);
      if (
        embeddedId !== undefined &&
        ejWorkbookForImages &&
        (!cellValue || String(cellValue).trim() === "-" || !isImageUrl(String(cellValue)))
      ) {
        try {
          let uploadedUrl = uploadedEmbeddedCache.get(embeddedId);
          if (!uploadedUrl) {
            const media = ejWorkbookForImages.getImage(embeddedId);
            if (media && media.buffer) {
              const ext = media.extension || "png";
              const mime = ext === "png" ? "image/png" : "image/jpeg";
              const imgFile = new File([media.buffer], `excel_evidence_${excelRowIdx}_${colIndex}.${ext}`, {
                type: mime,
              });
              const uploadRes = await apiClient.uploadFile(imgFile, "form");
              uploadedUrl = apiClient.resolveUploadedFileUrl(uploadRes) || "";
              if (uploadedUrl) {
                uploadedEmbeddedCache.set(embeddedId, uploadedUrl);
              }
            }
          }
          if (uploadedUrl) {
            cellValue = uploadedUrl;
          }
        } catch (uploadErr) {
          console.warn(`Failed to upload embedded image at row ${excelRowIdx + 1}, col ${colIndex + 1}:`, uploadErr);
        }
      }

      if (id === "submitterName") {
        let nameVal = cellValue ? String(cellValue).trim() : "Excel Import";
        if (nameVal && nameVal !== "Excel Import") {
          const match = nameVal.match(/^([^(]+?)\s*\([^)]+\)$/);
          if (match && match[1]) {
            nameVal = match[1].trim();
          }
        }
        singleResponse.submittedBy = nameVal || "Excel Import";
      } else if (id === "submitterEmail") {
        singleResponse.submitterContact.email = cellValue ? String(cellValue).trim() : "";
      } else if (id === "submittedAt") {
        singleResponse.submittedAt = cellValue;
      } else if (id === "parentResponseId") {
        singleResponse.parentResponseId = cellValue ? String(cellValue).trim() : undefined;
      } else if (id === "status") {
        singleResponse.status = cellValue ? String(cellValue).trim() : undefined;
      } else if (id === "isDispatched") {
        const str = String(cellValue || "").toLowerCase().trim();
        singleResponse.isDispatched = str === "yes" || str === "true";
      } else if (id === "dispatchedAt") {
        singleResponse.dispatchedAt = cellValue ? String(cellValue).trim() : undefined;
      } else {
        if (cellValue !== "" && cellValue !== null && cellValue !== undefined) {
          singleResponse.answers[id] = cellValue;
        }
      }
    }

    // Check if submittedAt is present in answers under common keys
    if (!singleResponse.submittedAt) {
      for (const [k, v] of Object.entries(singleResponse.answers)) {
        const lk = k.toLowerCase();
        if (lk === "timestamp" || lk === "date" || lk === "createdat" || lk.includes("submitted date")) {
          singleResponse.submittedAt = v;
          break;
        }
      }
    }

    // Parse submittedAt date or fallback to current date
    if (singleResponse.submittedAt !== undefined && singleResponse.submittedAt !== null && singleResponse.submittedAt !== "") {
      const parsedDate = parseExcelDate(singleResponse.submittedAt);
      if (parsedDate) {
        singleResponse.submittedAt = parsedDate.toISOString();
      } else {
        singleResponse.submittedAt = new Date().toISOString();
      }
    } else {
      singleResponse.submittedAt = new Date().toISOString();
    }

    // Default to the first chassis option if not specified and options are available
    if (form.chassisNumbers && form.chassisNumbers.length > 0) {
      const firstChassis = form.chassisNumbers[0];
      const defaultChassis = typeof firstChassis === "string" ? firstChassis : firstChassis?.chassisNumber;
      if (!singleResponse.answers["chassis_number"] && defaultChassis) {
        singleResponse.answers["chassis_number"] = defaultChassis;
      }
    }

    // Format answers using the standard form formatter
    const formatted = formatAnswersForSubmission(form, singleResponse.answers);
    singleResponse.answers = formatted.answers;

    responses.push(singleResponse);
  }

  console.log(`✅ Parsed ${responses.length} responses successfully.`);
  onProgress?.(totalRows, totalRows, `Successfully parsed ${responses.length} responses.`);

  return responses;
}

function parseChassisAnswer(value: string, type: string) {
  if (!value || typeof value !== "string") return value;

  const result: any = {
    chassisNumber: "",
    status: "",
    defectCategory: [],
    defects: [],
    zonesData: {}
  };

  if (type === "chassis-with-zone") {
    result.zone = [];
  }

  // Define valid zones for normalization to match ChassisWithZone.tsx
  const VALID_ZONES = ["Zone A+", "Zone A", "Zone B", "Zone C"];

  // Split by semicolon
  const parts = value.split(";").map((p) => p.trim());

  parts.forEach((part) => {
    const lowerPart = part.toLowerCase();
    if (lowerPart.startsWith("chassis:")) {
      result.chassisNumber = part.split(":")[1]?.trim() || "";
    } else if (lowerPart.startsWith("status:")) {
      result.status = part.split(":")[1]?.trim() || "";
    } else if ((lowerPart.startsWith("zones:") || lowerPart.startsWith("zone:")) && type === "chassis-with-zone") {
      const zonesStr = part.split(":")[1]?.trim() || "";
      const rawZones = zonesStr
        .split(",")
        .map((z) => z.trim())
        .filter(Boolean);

      // Normalize zone names to match ZONES constant in ChassisWithZone.tsx
      result.zone = rawZones.map(rz => {
        const found = VALID_ZONES.find(vz => vz.toLowerCase() === rz.toLowerCase());
        return found || rz;
      });
    } else if (lowerPart.startsWith("category:")) {
      const catStr = part.split(":")[1]?.trim() || "";
      result.defectCategory = catStr
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
    } else if (lowerPart.startsWith("defects:")) {
      const defectsStr = part.split(":")[1]?.trim() || "";
      // Split defects by comma, but be careful of commas inside remarks/brackets
      const defectItems = defectsStr.split(",").map((d) => d.trim()).filter(Boolean);

      result.defects = defectItems.map(item => {
        // Look for remark in () and URL in {}
        const remarkMatch = item.match(/\((.*?)\)/);
        const urlMatch = item.match(/\{(.*?)\}/);

        let name = item;
        if (remarkMatch) name = name.replace(remarkMatch[0], "");
        if (urlMatch) name = name.replace(urlMatch[0], "");

        return {
          name: name.trim(),
          remark: remarkMatch ? remarkMatch[1] : "",
          fileUrl: urlMatch ? urlMatch[1] : ""
        };
      });
    } else if (lowerPart.startsWith("evidence:")) {
      const evidenceStr = part.split(":")[1]?.trim() || "";
      const urlMatch = evidenceStr.match(/\{(.*?)\}/);
      result.evidenceUrl = urlMatch ? urlMatch[1] : (evidenceStr || "");
    }
  });

  // Populate zonesData for hierarchical UI compatibility
  if (type === "chassis-with-zone" && result.zone && result.zone.length > 0) {
    result.zone.forEach((z: string) => {
      if (!result.zonesData[z]) {
        result.zonesData[z] = { categories: [] };
      }

      if (result.defectCategory.length > 0) {
        result.defectCategory.forEach((catName: string) => {
          result.zonesData[z].categories.push({
            name: catName,
            defects: result.defects.map((d: any) => ({
              name: d.name,
              details: {
                remark: d.remark,
                fileUrl: d.fileUrl
              }
            }))
          });
        });
      }
    });
  }

  // Fallback for simple status-only input
  if (!result.status && (value === "Accepted" || value === "Rejected" || value === "Rework")) {
    result.status = value;
  }

  return result;
}

export function formatAnswersForSubmission(
  form: Question,
  parsedAnswers: ParsedAnswers,
) {
  const answers: Record<string, unknown> = {};

  // ===== CRITICAL: Keep EVERY single key from parsedAnswers =====
  // This ensures NO DATA IS LOST
  Object.entries(parsedAnswers).forEach(([key, value]) => {
    answers[key] = value;
  });

  // Handle regular form questions (convert types as needed)
  const flattenQuestions = (
    questions: FollowUpQuestion[],
  ): FollowUpQuestion[] => {
    const flattened: FollowUpQuestion[] = [];
    questions.forEach((q) => {
      flattened.push(q);
      if (q.followUpQuestions && q.followUpQuestions.length > 0) {
        flattened.push(...flattenQuestions(q.followUpQuestions));
      }
    });
    return flattened;
  };

  form.sections.forEach((section: Section) => {
    const allQuestions = flattenQuestions(section.questions);
    allQuestions.forEach((question) => {
      const answerValue = parsedAnswers[question.id];
      if (answerValue !== undefined) {
        if (question.type === "checkboxes" && typeof answerValue === "string") {
          answers[question.id] = answerValue
            .split("|")
            .map((a) => a.trim())
            .filter(Boolean);
        } else if (
          (question.type === "chassis-with-zone" ||
            question.type === "chassis-without-zone") &&
          typeof answerValue === "string"
        ) {
          answers[question.id] = parseChassisAnswer(answerValue, question.type);
        } else if (
          question.type === "zone-in" ||
          question.type === "zone-out"
        ) {
          const qId = question.id;
          const statusVal = parsedAnswers[qId] !== undefined ? String(parsedAnswers[qId]).trim() : "";
          const remarkVal = parsedAnswers[`${qId}__remark`] !== undefined ? String(parsedAnswers[`${qId}__remark`]).trim() : "";
          const evidenceVal = parsedAnswers[`${qId}__evidence`] !== undefined ? String(parsedAnswers[`${qId}__evidence`]).trim() : "";

          if (statusVal || remarkVal || evidenceVal) {
            const chassisVal = parsedAnswers["chassis_number"] || "";
            answers[qId] = {
              chassisNumber: chassisVal,
              status: statusVal,
              remark: remarkVal,
              evidenceUrl: isImageUrl(evidenceVal) ? convertGoogleDriveLink(evidenceVal) : evidenceVal,
            };
          }
          // Clean up the temporary __remark and __evidence keys to avoid polluting
          delete answers[`${qId}__remark`];
          delete answers[`${qId}__evidence`];
        } else if (question.type === "multipleChoice") {
          answers[question.id] = answerValue;
        } else if (question.type === "number" || question.type === "rating") {
          answers[question.id] = parseNumber(answerValue) || answerValue;
        } else if (question.type === "fileInput" || question.type === "image") {
          const imageUrl = String(answerValue).trim();
          answers[question.id] = isImageUrl(imageUrl)
            ? convertGoogleDriveLink(imageUrl)
            : imageUrl;
        } else if (question.type === "date") {
          const parsed = parseExcelDate(answerValue);
          answers[question.id] = parsed ? formatToDDMMYYYY(parsed) : answerValue;
        } else {
          answers[question.id] = answerValue;
        }
      }

      // Attach any separate "<Question> - Evidence" column value onto the question answer
      const rawEvidenceVal = parsedAnswers[`${question.id}__evidence`];
      if (rawEvidenceVal !== undefined && rawEvidenceVal !== null) {
        const evidenceStr = String(rawEvidenceVal).trim();
        if (evidenceStr && evidenceStr !== "-") {
          const resolvedEvidence = isImageUrl(evidenceStr)
            ? convertGoogleDriveLink(evidenceStr)
            : evidenceStr;
          const currentAns = answers[question.id];
          if (currentAns && typeof currentAns === "object" && !Array.isArray(currentAns)) {
            const objAns = currentAns as Record<string, any>;
            if (!objAns.evidenceUrl) objAns.evidenceUrl = resolvedEvidence;
            if (!objAns.inspectionFileUrl) objAns.inspectionFileUrl = resolvedEvidence;
            if (!objAns.fileUrl) objAns.fileUrl = resolvedEvidence;
          } else if (question.type === "fileInput" || question.type === "image") {
            if (!currentAns || currentAns === "-") {
              answers[question.id] = resolvedEvidence;
            }
          } else {
            const statusText =
              currentAns !== undefined && currentAns !== null && String(currentAns).trim() !== "-"
                ? String(currentAns).trim()
                : "";
            answers[question.id] = {
              status: statusText,
              inspectionStatus: statusText,
              inspectionFileUrl: resolvedEvidence,
              fileUrl: resolvedEvidence,
              evidenceUrl: resolvedEvidence,
            };
          }
        }
        delete answers[`${question.id}__evidence`];
      }
    });
  });

  console.log("📤 FINAL formatted answers:", {
    totalKeys: Object.keys(answers).length,
    syntheticKeys: Object.keys(answers).filter((k) =>
      k.startsWith("synthetic_"),
    ).length,
    photoKeys: Object.keys(answers).filter((k) => k.includes("_photo_")).length,
    regularKeys: Object.keys(answers).filter(
      (k) =>
        !k.startsWith("synthetic_") &&
        !k.includes("_photo_") &&
        k.match(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        ),
    ).length,
  });

  return { answers };
}