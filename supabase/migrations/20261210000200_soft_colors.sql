-- 진한 색상표를 연한 파스텔 색상표로 바꾼다.
update public.listings as l set color = m.soft
from (values
  ('#c2410c', '#f4b59f'), ('#1d4ed8', '#a9c8ee'), ('#15803d', '#a8d0b0'), ('#a21caf', '#c9b8ec'),
  ('#0e7490', '#9ed6d0'), ('#b91c1c', '#efb0c1'), ('#6d28d9', '#f0d48a'), ('#854d0e', '#d6c3ad')
) as m(deep, soft)
where l.color = m.deep;
