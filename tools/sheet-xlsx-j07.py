# Helper for tools/sheet-xlsx-j07.mjs: makes the workbook to open, and reads back the one Siyagah saves, with openpyxl (a separate program's code).
# python3 -I sheet-xlsx-j07.py make <out.xlsx> | read <in.xlsx>
import sys, json, datetime
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.formula import ArrayFormula

def make(path):
    wb = openpyxl.Workbook(); a = wb.active; a.title = 'Money'
    for r in [['Item', 'Cost', 'When', 'Code', 'Rate'], ['Rent', 1250.5, datetime.date(2026, 12, 31), '0412', 0.075], ['Food', 320, datetime.date(2027, 1, 5), '=not a formula', 0.5], ['Total', None, None, None, None]]:
        a.append(r)
    a['D3'].data_type = 's'
    a['B4'] = '=SUM(B2:B3)'; a['C4'] = "=Other!A1*2"; a['D4'] = '=NoSuchThing(1)'; a['E4'] = True
    a['B2'].number_format = '"$"#,##0.00'; a['E2'].number_format = '0.0%'; a['B3'].number_format = '#,##0'
    a['A1'].font = Font(bold=True); a['A2'].font = Font(italic=True); a['A1'].fill = PatternFill('solid', fgColor='1F3864'); a['B1'].fill = PatternFill('solid', fgColor='FFF2CC')
    a['B1'].alignment = Alignment(horizontal='center'); a['A4'].border = Border(top=Side('thin'), bottom=Side('double'))
    a['A6'] = 'Merged'; a.merge_cells('A6:C6'); a.freeze_panes = 'A2'; a.column_dimensions['A'].width = 24
    a['A7'] = '9:30 pm'; a['B7'] = datetime.time(9, 30); a['B7'].number_format = 'h:mm'
    for i in range(1, 6): a.cell(8, i, i)
    a['A9'] = ArrayFormula('A9:E9', '=A8:E8*10')
    a['A10'] = '=_xlfn.XLOOKUP("Food",A2:A3,B2:B3)'
    a['B10'] = '=A8*2'; a['C10'] = '=B8*2'
    b = wb.create_sheet('Other'); b['A1'] = 21; b['B1'] = "=Money!B4+1"; b['C1'] = "='My list'!A1"
    c = wb.create_sheet('My list'); c['A1'] = 'last'
    wb.save(path)

def read(path):
    out = {}
    wb = openpyxl.load_workbook(path)
    for ws in wb.worksheets:
        cells = {}
        for row in ws.iter_rows():
            for c in row:
                v = c.value
                if v is None and not c.has_style: continue
                if isinstance(v, ArrayFormula): v = ['array', v.ref, v.text]
                elif isinstance(v, (datetime.datetime, datetime.date, datetime.time)): v = ['date', v.isoformat()]
                cells[c.coordinate] = {'v': v, 'f': c.number_format, 'b': bool(c.font.b), 'i': bool(c.font.i), 'bg': c.fill.fgColor.rgb if c.fill.fill_type == 'solid' else None,
                                       'al': c.alignment.horizontal, 'bd': ''.join(s[0] for s in ['top', 'bottom', 'left', 'right'] if getattr(c.border, s).style)}
        out[ws.title] = {'cells': cells, 'merged': [str(m) for m in ws.merged_cells.ranges], 'frozen': ws.freeze_panes, 'widthA': ws.column_dimensions['A'].width}
    print(json.dumps(out))

(make if sys.argv[1] == 'make' else read)(sys.argv[2])
