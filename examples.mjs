const place=(zone,available='06:00-24:00',preferred='08:00-18:00',days='12345')=>({zone,available,preferred,days})
const three=[place('America/New_York'),place('Europe/London'),place('Australia/Melbourne')]
const base={start:'2027-03-03',weeks:8,minutes:60,budget:2,slots:['11:00','12:00','20:00','21:00','22:00'],sites:three,blocks:[]}
const around=zone=>place(zone,'00:00-24:00','09:00-18:00','1234567')
export const examples={
  relay:{...base,blocks:['20:00','21:00','22:00'].map(slot=>({week:4,slot}))},
  published:{...base,start:'2025-03-31',weeks:1,budget:0,slots:['07:00'],
    sites:['Europe/London','Asia/Tokyo','Australia/Melbourne'].map(around)},
  rotate:{...base,start:'2027-03-01',slots:['07:00','2@00:00'],sites:[around('America/Los_Angeles'),place('Europe/London','00:00-24:00','07:00-18:00','1234567'),around('Asia/Tokyo')]},
  forced:{...base,budget:1,slots:['11:00','21:00'],blocks:[{week:2,slot:'11:00'},{week:5,slot:'21:00'},{week:7,slot:'11:00'}]},
  fold:{...base,start:'2026-10-25',weeks:3,budget:1,minutes:90,slots:['05:30','06:30'],
    sites:[place('America/New_York','00:00-03:00','01:00-02:00','7'),around('Asia/Kathmandu')]},
  closed:{...base,slots:['11:00','12:00'],sites:[place('America/New_York','08:00-18:00'),three[1],three[2]]}
}
