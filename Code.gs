function doPost(e){
  const d=JSON.parse(e.postData.contents);
  const safe=v=>"'"+String(v).slice(0,500);
  SpreadsheetApp.getActiveSpreadsheet().getSheets()[0].appendRow(
    [new Date(),safe(d.name),safe(d.phone),safe(d.address),
     safe(d.items),Number(d.total),safe(d.method)]);
  return ContentService.createTextOutput("ok");
}
