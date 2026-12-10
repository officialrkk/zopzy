import type { BillDetails, ClosedOrder, SellerAccount } from './types';

function pdfAscii(text: string | number | null | undefined): string {
  return String(text ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/·/g, '|')
    .replace(/×/g, 'x')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfEscape(text: string | number | null | undefined): string {
  return pdfAscii(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function formatPdfMoney(amount: number): string {
  const num = Number(amount) || 0;
  return 'Rs. ' + num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function truncateText(text: string, maxLen: number): string {
  const clean = pdfAscii(text);
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(0, maxLen - 3)) + '...';
}

export function buildInvoicePdfBlob(
  bill: BillDetails,
  store: Pick<SellerAccount, 'shopName' | 'address' | 'pincode' | 'gstin' | 'fssai'>,
  options?: { hideCustomerContact?: boolean }
): Blob {
  const hideCustomerContact = Boolean(options?.hideCustomerContact);
  const pages: string[] = [];
  let cmds: string[] = [];
  let y = 780;

  const pushPage = () => {
    pages.push(cmds.join('\n'));
    cmds = [];
    y = 780;
  };

  const addText = (
    x: number,
    yPos: number,
    text: string,
    size = 10,
    bold = false,
    rgb: [number, number, number] = [0.06, 0.09, 0.16]
  ) => {
    cmds.push(
      `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb[0]} ${rgb[1]} ${rgb[2]} rg 1 0 0 1 ${x} ${yPos} Tm (${pdfEscape(text)}) Tj ET`
    );
  };

  const addLine = (x1: number, y1: number, x2: number, y2: number, gray = 0.85, width = 0.75) => {
    cmds.push(`${width} w ${gray} ${gray} ${gray} RG ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  cmds.push('0.06 0.09 0.16 rg 40 742 515 54 re f');
  addText(56, 774, 'ZOPZY DISTRIBUTOR TAX INVOICE', 14, true, [1, 1, 1]);
  addText(56, 756, `Invoice: ${bill.invoiceNo}   |   Order ID: ${bill.id}`, 9.5, false, [0.8, 0.85, 0.92]);
  addText(410, 774, bill.statusLabel.toUpperCase(), 9.5, true, [0.53, 0.94, 0.67]);
  addText(410, 756, `${bill.timestampLabel}: ${bill.timestampValue}`, 8.5, false, [0.8, 0.85, 0.92]);

  y = 716;
  addText(40, y, 'BILLED BY (DISTRIBUTOR)', 8.5, true, [0.39, 0.45, 0.55]);
  addText(310, y, hideCustomerContact ? 'CUSTOMER & LOGISTICS DETAILS' : 'CUSTOMER & DELIVERY DETAILS', 8.5, true, [0.39, 0.45, 0.55]);
  y -= 15;
  addText(40, y, truncateText(store.shopName || 'Zopzy Partner Store', 42), 11, true);
  addText(
    310,
    y,
    truncateText(hideCustomerContact ? bill.customerName : `${bill.customerName} (${bill.customerPhone})`, 42),
    11,
    true
  );
  y -= 14;
  addText(
    40,
    y,
    truncateText(`${store.address || ''} ${store.pincode ? 'PIN ' + store.pincode : ''}`, 46),
    9,
    false,
    [0.28, 0.33, 0.41]
  );
  if (!hideCustomerContact) {
    addText(310, y, truncateText(bill.deliveryAddress || bill.area, 46), 9, false, [0.28, 0.33, 0.41]);
  } else {
    addText(310, y, truncateText(`Payment: ${bill.paymentMode}`, 46), 8.5, false, [0.28, 0.33, 0.41]);
  }
  y -= 13;
  addText(
    40,
    y,
    truncateText(`GSTIN: ${store.gstin || 'N/A'} | FSSAI: ${store.fssai || 'N/A'}`, 46),
    8.5,
    false,
    [0.28, 0.33, 0.41]
  );
  if (!hideCustomerContact) {
    addText(310, y, truncateText(`Payment: ${bill.paymentMode}`, 46), 8.5, false, [0.28, 0.33, 0.41]);
    y -= 13;
  }
  addText(310, y, truncateText(`Fleet: ${bill.deliveryPartner}`, 46), 8.5, false, [0.28, 0.33, 0.41]);

  y -= 16;
  addLine(40, y, 555, y, 0.78, 1);
  y -= 18;

  const drawTableHeader = () => {
    cmds.push(`0.95 0.96 0.98 rg 40 ${y - 6} 515 20 re f`);
    addText(48, y, '#', 8.5, true, [0.35, 0.41, 0.5]);
    addText(72, y, 'GROCERY ITEM', 8.5, true, [0.35, 0.41, 0.5]);
    addText(340, y, 'QTY', 8.5, true, [0.35, 0.41, 0.5]);
    addText(395, y, 'RATE', 8.5, true, [0.35, 0.41, 0.5]);
    addText(478, y, 'AMOUNT', 8.5, true, [0.35, 0.41, 0.5]);
    y -= 20;
  };

  drawTableHeader();

  bill.items.forEach((item, idx) => {
    if (y < 140) {
      pushPage();
      addText(40, y, `ZOPZY TAX INVOICE (CONT.) - ${bill.invoiceNo}`, 11, true);
      y -= 24;
      drawTableHeader();
    }
    const lineTotal = Number(item.qty) * Number(item.price);
    addText(48, y, String(idx + 1), 9.5);
    addText(72, y, truncateText(item.name, 46), 9.5);
    addText(340, y, String(item.qty), 9.5);
    addText(395, y, formatPdfMoney(item.price), 9.5);
    addText(478, y, formatPdfMoney(lineTotal), 9.5, true);
    y -= 8;
    addLine(40, y, 555, y, 0.9, 0.5);
    y -= 15;
  });

  if (y < 150) {
    pushPage();
  }

  y -= 6;
  const totalUnits = bill.items.reduce((s, i) => s + Number(i.qty), 0);
  addText(330, y, `Items Subtotal (${totalUnits} units):`, 9.5, false, [0.28, 0.33, 0.41]);
  addText(478, y, formatPdfMoney(bill.gross), 9.5);
  y -= 15;
  addText(330, y, 'Delivery & Handling:', 9.5, false, [0.28, 0.33, 0.41]);
  addText(478, y, 'Included', 9.5);
  y -= 10;
  addLine(325, y, 555, y, 0.78, 0.8);
  y -= 16;
  addText(330, y, 'Customer Bill Total:', 10.5, true);
  addText(478, y, formatPdfMoney(bill.gross), 10.5, true);
  y -= 16;

  if (bill.source === 'cancelled') {
    addText(330, y, 'Order Cancelled:', 9.5, false, [0.72, 0.11, 0.11]);
    addText(478, y, 'No Fee Charged', 9.5, false, [0.72, 0.11, 0.11]);
  } else {
    addText(330, y, 'Zopzy Commission (10%):', 9.5, false, [0.72, 0.11, 0.11]);
    addText(478, y, '-' + formatPdfMoney(bill.commission), 9.5, false, [0.72, 0.11, 0.11]);
    y -= 16;
    addText(
      330,
      y,
      `Net Distributor ${bill.source === 'closed' ? 'Credited' : 'Receivable'}:`,
      10.5,
      true,
      [0.08, 0.5, 0.24]
    );
    addText(478, y, formatPdfMoney(bill.net), 10.5, true, [0.08, 0.5, 0.24]);
  }

  addLine(40, 56, 555, 56, 0.88, 0.6);
  addText(40, 42, 'Generated electronically by Zopzy Distributor Portal. All amounts in INR.', 8, false, [0.45, 0.5, 0.58]);
  pushPage();

  const objects: Array<{ id: number; body: string }> = [];
  const pageCount = pages.length;
  const font1Id = 3;
  const font2Id = 4;
  const firstPageId = 5;
  const kidsRefs: string[] = [];

  for (let i = 0; i < pageCount; i++) {
    const pageId = firstPageId + i * 2;
    const contentId = pageId + 1;
    kidsRefs.push(`${pageId} 0 R`);
    const streamData = pages[i];
    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentId} 0 R >>`,
    });
    objects.push({
      id: contentId,
      body: `<< /Length ${streamData.length} >>\nstream\n${streamData}\nendstream`,
    });
  }

  const orderedObjects = [
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: `<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pageCount} >>` },
    { id: font1Id, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    { id: font2Id, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>' },
    ...objects,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of orderedObjects) {
    offsets.push(pdf.length);
    pdf += `${obj.id} 0 obj\n${obj.body}\nendobj\n`;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${orderedObjects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${orderedObjects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return new Blob([pdf], { type: 'application/pdf' });
}

export function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportClosedOrdersCsv(
  closedOrders: ClosedOrder[],
  options?: { includeArea?: boolean }
): void {
  const includeArea = Boolean(options?.includeArea);
  const headers = [
    'Order ID',
    'Invoice No',
    'Customer',
    ...(includeArea ? ['Area'] : []),
    'Delivery Partner',
    'Delivered At',
    'Gross Sales (INR)',
    'Zopzy Commission 10% (INR)',
    'Net Earnings (INR)',
  ];
  const rows = closedOrders.map((o) => [
    o.id,
    o.invoiceNo,
    o.customerName,
    ...(includeArea ? [o.area] : []),
    o.deliveryPartner,
    o.deliveredAt,
    Number(o.grossTotal).toFixed(2),
    Number(o.commissionAmount).toFixed(2),
    Number(o.netEarnings).toFixed(2),
  ]);
  const csv = [headers, ...rows]
    .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  triggerDownloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'zopzy-commission-report.csv');
}
