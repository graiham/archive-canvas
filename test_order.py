import archive_canvas as m
from types import SimpleNamespace as NS
from unittest.mock import patch
import sys
rows=[{'Asset ID':str(i),'Bytes':1000-i} for i in range(1,401)]
m.connect=lambda *args:(None,[NS(id=n) for n in (400,3,400,2,1)],1,None)
for ordered in (False,True):
    remaining={r['Asset ID']:r for r in rows if r['Asset ID'] in ('3','400')}
    args=NS(selected=rows,username='',cookie_directory='',size_order=ordered)
    result=[]
    for rank,asset,*_ in m.transfer_queue(args,remaining):
        remaining.pop(str(asset.id))
        result.append(rank)
    assert result==([3,400] if ordered else [400,3])
with patch.object(m,'verify_receipt',return_value='test'),patch('builtins.input',return_value='s'):
    assert m.rolling_review(None,dict(source_sha256='a',sha256='a',original_filename='test',capture_date='',bytes=1))=='s'
try:m.rolling_review(None,{'sha256':'x'})
except m.ArchiveError: pass
else: raise AssertionError
