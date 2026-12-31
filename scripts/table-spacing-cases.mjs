import assert from "node:assert/strict";

function table({ column = 1, check = true, rule = "", gap = 1 } = {}) {
  function row(tag, name) {
    const cells = ["Order", "Code", "Item", "Status", "Price", "Total"].map((label, index) => {
      const box = column === 0 ? '<input type="checkbox" aria-label="Select">' :
        '<button role="checkbox" aria-checked="false" aria-label="Select"></button>';
      const content = check && index === column ? box : label;
      const wrapped = check && column > 0 && [1, 3, 4].includes(index);
      return `<${tag}>${wrapped ? `<div>${content}</div>` : content}</${tag}>`;
    });
    return `<tr class="${name}">${cells.join("")}</tr>`;
  }
  return `<style>
    table { border-collapse:collapse }
    th,td { padding:8px; text-align:left }
    button,input { width:20px; height:20px; margin:0 }
    tr > :nth-child(${gap + 1}) { padding-right:0 }
    ${rule}
    </style>
    <table><thead>${row("th", "heading")}</thead>
      <tbody>${["first", "second", "third"].map(name => row("td", name)).join("")}</tbody>
    </table>`;
}

export const tableSpacingCases = [
  ...[0, 1].map(column => ({
    name: `selection gutter in repeated checkbox column ${column + 1}`,
    html: table({ column, gap: column }),
    verify(report) {
      const variants = report.consistency.text.properties.paddingRight.variants;
      assert.equal(variants.find(v => v.value === "0px").count, 3);
    },
  })),
  {
    name: "checkbox column with a single missing gutter",
    html: table({ column: 0, gap: 0, rule: "tr:not(.second) > :first-child { padding-right:8px }" }),
    expected: ["outlier", "component-inconsistency"],
  },
  {
    name: "a recurring zero gutter on ordinary text cells still needs review",
    html: table({ check: false }),
    expected: [...Array(3).fill("outlier"), ...Array(4).fill("component-inconsistency")],
  },
  {
    name: "a selection gutter does not mask an unrelated vertical spacing error",
    html: table({ rule: ".second td:nth-child(3) { padding-top:0 }" }),
    expected: ["outlier", "component-inconsistency", "component-inconsistency"],
  },
];
