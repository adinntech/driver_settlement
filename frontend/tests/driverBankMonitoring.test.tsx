import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import DriverBankMonitoring from "../src/components/DriverBankMonitoring";
import { DriverBankPanel } from "../src/components/DriverBank";
import { bankFormFrom, type BankView } from "../src/utils/driverBank";

const bank = { accountName: "Murugan K", accountNumber: "123456789012", bankName: "State Bank of India", ifscCode: "SBIN0001234" };

test("RSA Driver Details shows the full bank details with Edit and Version History", () => {
  const html = renderToStaticMarkup(<DriverBankMonitoring driverId={"a".repeat(24)} bank={bank} />);
  for (const v of ["Account Name", "Account Number", "Bank Name", "IFSC", "Murugan K", "123456789012", "State Bank of India", "SBIN0001234", "Edit Bank Details", "Version History"]) assert.ok(html.includes(v), v);
});

test("RBP's bank panel (no onEdit) offers no Edit button", () => {
  const view: BankView = { driverId: "a".repeat(24), driverNumber: "DR-1", ...bank, hasBankDetails: true } as BankView;
  const noop = () => undefined;
  const html = renderToStaticMarkup(<DriverBankPanel bank={view} editing={false} form={bankFormFrom(view)} onChange={noop} onSave={noop} onCancel={noop} />);
  assert.ok(html.includes("123456789012") && !/Edit Bank Details|Add Bank Details/.test(html));
});
