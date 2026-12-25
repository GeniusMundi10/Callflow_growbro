import { describe, expect, it } from "vitest";
import { checkPerson, cleanMobile, listSummary, looksBinary, NEW_COMPANY_TEAMS as TEAMS, parseTeam, whole } from "./team";

const person = { full_name: "Sample One", email: "one@example.test", mobile: "9810000001", role: "agent" as const, team: "sales" };

describe("parseTeam", () => {
  it("reads rows without a header, from a CSV or pasted from a spreadsheet", () => {
    expect(parseTeam("Sample One,One@example.test,9810000001,agent,sales\r\n\r\n")).toEqual([person]);
    expect(parseTeam("Sample One\tone@example.test\t9810000001\tAgent\tsales")).toEqual([person]);
  });
  it("follows a header in any order and keeps commas inside quotes", () => {
    expect(parseTeam('\uFEFFEmail,Full name,Phone number,Team\none@example.test,"One, Sample",9810000001,ops')).toEqual([{ ...person, full_name: "One, Sample", team: "ops" }]);
  });
  it("matches mobile and phone before number", () => {
    const [row] = parseTeam("Employee number,Name,Email,Mobile\n1042,Sample One,one@example.test,9810000001");
    expect(row.mobile).toBe("9810000001");
    expect(parseTeam("Name,Email,Number\nSample One,one@example.test,9810000001")[0].mobile).toBe("9810000001"); // "number" alone still works
  });
  it("takes two known headings as a header row, with or without an email column", () => {
    expect(parseTeam("Name,Phone\nSample One,9810000001")).toHaveLength(1);
    expect(parseTeam("Name,Phone\nSample One,9810000001")[0].full_name).toBe("Sample One");
    // one known word is just somebody's name; a row holding an email is data
    expect(parseTeam("Name Rao,one@example.test,9810000001")[0].full_name).toBe("Name Rao");
  });
  it("matches teams by key or name, ignoring case, and keeps an unknown one as written", () => {
    expect(parseTeam("A B,a@example.test,9810000001,agent,OPERATIONS\nC D,c@example.test,9810000002,agent,Hr\nE F,e@example.test,9810000003,agent,Front desk\nG H,g@example.test,9810000004,agent,").map((p) => p.team)).toEqual(["ops", "hr", "Front desk", "sales"]);
  });
  it("knows the usual words for a role", () => {
    const roles = ["Administrator", "team lead", "Team Leader", "sales manager", "Supervisor", "admin", "Manager", ""].map((r) => parseTeam(`A B,a@example.test,9810000001,${r}`)[0]);
    expect(roles.map((p) => p.role)).toEqual(["admin", "manager", "manager", "manager", "manager", "admin", "manager", "agent"]);
    expect(roles.every((p) => !p.note)).toBe(true);
  });
  it("turns any other role into Agent and says so, owner included", () => {
    const [ceo, owner] = parseTeam("A B,a@example.test,9810000001,ceo\nC D,c@example.test,9810000002,owner");
    expect(ceo).toMatchObject({ role: "agent", note: 'Role "ceo" isn\'t known, set to Agent' });
    expect(owner.role).toBe("agent");
    expect(owner.note).toBeTruthy();
  });
});

describe("lists", () => {
  it("refuses a spreadsheet or other binary file read as text", () => {
    expect(looksBinary("PK\u0003\u0004\u0000\u0000xl/workbook.xml")).toBe(true);
    expect(looksBinary("\uFFFD\uFFFD\uFFFD\uFFFDJFIF\uFFFD\uFFFD")).toBe(true);
    expect(looksBinary("Sample One,one@example.test,9810000001,agent,sales\n")).toBe(false);
  });
  it("counts what was found and what needs fixing", () => {
    expect(listSummary(12, 3)).toBe("Found 12 people, 3 need fixing");
    expect(listSummary(1, 1)).toBe("Found 1 person, 1 needs fixing");
    expect(listSummary(5, 0)).toBe("Found 5 people");
    expect(listSummary(0, 0)).toMatch(/No people found/);
  });
});

describe("checkPerson", () => {
  it("accepts a good row and names each problem", () => {
    expect(checkPerson(person, [], TEAMS)).toEqual({});
    expect(Object.keys(checkPerson({ full_name: "", email: "nope", mobile: "123", team: "" }, [], TEAMS))).toEqual(["full_name", "email", "mobile", "team"]);
  });
  it("catches duplicates however they are written", () => {
    expect(checkPerson(person, [{ full_name: "other person", email: "ONE@example.test ", mobile: "+91 98100 00001" }], TEAMS)).toEqual({ email: "Same email twice", mobile: "Same number twice" });
    expect(cleanMobile("+91 98100-00001")).toBe("9810000001");
  });
  it("flags the same name twice, ignoring case and spacing", () => {
    expect(checkPerson(person, [{ full_name: "  SAMPLE   one", email: "x@example.test", mobile: "9810000009" }], TEAMS)).toEqual({ full_name: "Same name twice" });
  });
  it("flags a team that isn't one of the company's, and skips the check for an owner", () => {
    expect(checkPerson({ ...person, team: "Front desk" }, [], TEAMS).team).toBe('Team "Front desk" isn\'t one of the teams');
    expect(checkPerson({ ...person, team: "" }, [], null)).toEqual({});
  });
});

describe("whole", () => {
  it("is digits only, inside the range", () => {
    expect([whole("5", 1, 1000), whole("1000", 1, 1000), whole("1001", 1, 1000), whole("0", 1, 1000), whole("1,000", 1, 1000), whole("", 1, 1000), whole(" 7 ", 1, 1000)]).toEqual([true, true, false, false, false, false, true]);
  });
});
