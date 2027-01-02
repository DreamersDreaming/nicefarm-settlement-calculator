/* ============================================================
   data.js — 시연용 합성 데이터 (모두 가상, 고객사명 마스킹)
   고객사: S 영농조합법인 / 유통사: 대형마트 A, 온라인몰 B 등
   ============================================================ */
(function (global) {
  'use strict';

  var AS_OF = '2026-12-05T23:45:00+09:00';
  var PAYEE_WALLET = '5xrGJvsXsrYWrtba8cGG6KQFYECa5XU6Jr4vJzzbfnfy'; // Devnet 전용 데모 지갑 (실자산 없음)

  var lots = [
    {
      id: 'S-1105-A',
      title: '샤인머스캣 2kg · 특',
      item: '샤인머스캣',
      distributor: '대형마트 A',
      shipped: '2026-11-05',
      qty: 600,
      unitContract: 8000,
      unitActual: 8000,
      invoiceNo: '2026-1105-00418271',
      claim: 4800000,
      deduction: 0,
      deductionNote: '반품·감모 없음',
      dispute: 0,
      offset: 100000,
      offsetNote: '전월 파렛트 임대료 상계',
      paid: 4700000,
      unsettled: 0,
      status: 'PASS',
      reason: '전 증빙 일치',
      anomaly: null,
      limitRate: 0.5,
      evidence: [
        { name: '정산서', src: '대형마트 A 정산서 PDF', state: 'match', note: '청구 4,800,000원 · 반품 0 · 감모 0' },
        { name: '세금계산서', src: '국세청 전자세금계산서', state: 'match', note: '4,800,000원 · 승인번호 2026-1105-00418271' },
        { name: '통장 입금', src: '농협 입금 내역', state: 'match', note: '4,700,000원 입금 (계약 상계 100,000원 반영)' },
        { name: '계근표·송장', src: '물류 계근표', state: 'match', note: '600kg · 송장 수량 일치' }
      ]
    },
    {
      id: 'S-1106-B',
      title: '사과(부사) 10kg · 상',
      item: '사과(부사)',
      distributor: '대형마트 A',
      shipped: '2026-11-06',
      qty: 1500,
      unitContract: 4000,
      unitActual: 4000,
      invoiceNo: '2026-1106-00419004',
      claim: 6000000,
      deduction: 300000,
      deductionNote: '감모 5% (75kg) 공제 합의',
      dispute: 0,
      offset: 0,
      offsetNote: '',
      paid: 5700000,
      unsettled: 0,
      status: 'PASS',
      reason: '감모 공제 합의 일치',
      anomaly: null,
      limitRate: 0.5,
      evidence: [
        { name: '정산서', src: '대형마트 A 정산서 PDF', state: 'match', note: '청구 6,000,000원 · 감모 300,000원 공제' },
        { name: '세금계산서', src: '국세청 전자세금계산서', state: 'match', note: '6,000,000원 · 승인번호 2026-1106-00419004' },
        { name: '통장 입금', src: '농협 입금 내역', state: 'match', note: '5,700,000원 입금 (감모 공제 반영)' },
        { name: '감모 합의', src: '카카오톡 담당자 합의 캡처', state: 'match', note: '감모 75kg · 5% 공제 합의 확인' }
      ]
    },
    {
      id: 'S-1106-C',
      title: '감귤 5kg · 특',
      item: '감귤',
      distributor: '온라인몰 B',
      shipped: '2026-11-06',
      qty: 300,
      unitContract: 8000,
      unitActual: 12500,
      invoiceNo: '2026-1106-00419077',
      claim: 3750000,
      deduction: 0,
      deductionNote: '',
      dispute: 500000,
      offset: 0,
      offsetNote: '',
      paid: 3000000,
      unsettled: 250000,
      status: 'HOLD',
      reason: '단가 급등 · 반품 분쟁 미확정',
      anomaly: {
        type: '단가 급등',
        title: '정산 단가가 계약 단가의 1.56배',
        detail: '계약 단가 8,000원/kg → 정산 단가 12,500원/kg (300kg). 평월 동일 품목 단가 대비 +56%로, 특판 합의 증빙이 없어 반품 분쟁 500,000원과 함께 보류했습니다.'
      },
      limitRate: null,
      evidence: [
        { name: '정산서', src: '온라인몰 B 정산서 PDF', state: 'warn', note: '청구 3,750,000원 · 단가 12,500원/kg (계약 8,000원)' },
        { name: '세금계산서', src: '국세청 전자세금계산서', state: 'match', note: '3,750,000원 발행 확인' },
        { name: '통장 입금', src: '농협 입금 내역', state: 'warn', note: '3,000,000원 입금 · 분쟁 500,000원 · 미확정 250,000원' },
        { name: '반품 캡처', src: '카카오톡 반품 요청', state: 'warn', note: '변색 40박스 반품 요청 · 분쟁 진행 중' }
      ]
    },
    {
      id: 'S-1107-D',
      title: '양배추 8kg · 상',
      item: '양배추',
      distributor: '대형마트 A',
      shipped: '2026-11-07',
      qty: 1400,
      unitContract: 2000,
      unitActual: 2000,
      invoiceNo: '2026-1107-00420331',
      claim: 2800000,
      deduction: 0,
      deductionNote: '반품·감모 없음',
      dispute: 0,
      offset: 0,
      offsetNote: '',
      paid: 2800000,
      unsettled: 0,
      status: 'REVIEW',
      reason: '출하량 급증 (평월 3.5배)',
      anomaly: {
        type: '출하량 급증',
        title: '평월 대비 출하량 3.5배',
        detail: '평월 동일 품목 출하 400kg → 이번 정산 1,400kg(3.5배). 금액은 전액 입금되어 채권 손실은 없지만, 이상 패턴으로 금융사 심사 참고 대상에 올렸습니다(한도 산정 제외).'
      },
      limitRate: null,
      evidence: [
        { name: '정산서', src: '대형마트 A 정산서 PDF', state: 'match', note: '청구 2,800,000원 · 1,400kg' },
        { name: '세금계산서', src: '국세청 전자세금계산서', state: 'match', note: '2,800,000원 발행 확인' },
        { name: '통장 입금', src: '농협 입금 내역', state: 'match', note: '2,800,000원 전액 입금' },
        { name: '출하 이력', src: '머니락 LOT 이력', state: 'warn', note: '평월 평균 400kg · 당월 1,400kg (3.5배)' }
      ]
    },
    {
      id: 'S-1108-E',
      title: '배(신고) 15kg · 특',
      item: '배(신고)',
      distributor: '온라인몰 B',
      shipped: '2026-11-08',
      qty: 3120,
      unitContract: 1000,
      unitActual: 1000,
      invoiceNo: '2026-1108-00421750',
      claim: 3120000,
      deduction: 0,
      deductionNote: '',
      dispute: 0,
      offset: 0,
      offsetNote: '',
      paid: 0,
      unsettled: 3120000,
      status: 'CONFLICT',
      reason: '증빙 불일치 · 입금 미확인',
      anomaly: {
        type: '증빙 불일치',
        title: '세금계산서 발행 vs 통장 입금 0원',
        detail: '세금계산서는 3,120,000원 발행되었으나 통장 입금 내역이 없고, 계근표 수량(2,600kg)이 정산서(3,120kg)와 520kg 차이납니다. 증빙 3자 대조 실패로 채권 확정을 보류했습니다.'
      },
      limitRate: null,
      evidence: [
        { name: '정산서', src: '온라인몰 B 정산서 PDF', state: 'warn', note: '청구 3,120,000원 · 3,120kg' },
        { name: '세금계산서', src: '국세청 전자세금계산서', state: 'match', note: '3,120,000원 발행 (2026-11-08)' },
        { name: '통장 입금', src: '농협 입금 내역', state: 'missing', note: '해당 금액 입금 내역 없음' },
        { name: '계근표·송장', src: '물류 계근표', state: 'mismatch', note: '2,600kg 계근 · 정산서 대비 520kg 부족' }
      ]
    }
  ];

  var pipeline = [
    { key: 'upload', title: '증빙 업로드·LOT 발급', time: '약 2분', desc: '정산서·세금계산서·통장·반품 캡처 → 출하 LOT ID 발급 및 원본 SHA-256 생성' },
    { key: 'extract', title: 'AI 추출·대조', time: '약 7분', desc: '반품·감모·계약상계 자동 추출, AI 추출값과 담당자 확정값 분리 저장(특허 15항)' },
    { key: 'calc', title: '고정 산식 검산', time: '0.0034초', desc: '반품 차감 후 실수취액과 보수적 한도(50~60%) 산출, 4단계 판정' },
    { key: 'anchor', title: '온체인 증빙 준비', time: '즉시', desc: 'PASS LOT의 해시·확정 금액·상태를 Solana Devnet Memo로 기록' }
  ];

  var oracles = [
    { key: 'nts', name: '국세청 전자세금계산서', src: 'hometax.go.kr · 발행 승인번호 대조', hash: 'a91f…7c02' },
    { key: 'market', name: '도매시장 공판장 정산', src: '공판장 정산 API · 경매 낙찰가 대조', hash: '5d3b…e114' },
    { key: 'logistics', name: '물류 계근·송장', src: '운송사 계근표 · 송장 수량 대조', hash: 'c07e…39af' }
  ];

  var escrow = {
    id: 'ESC-2026-1205-001',
    payer: '대형마트 A',
    payerWallet: 'Dm4Q7tKk3Wq9xVt2hJ8sLp6nRcYbA1uE5zFgH3mNjKs',
    payee: 'S 영농조합법인',
    payeeWallet: PAYEE_WALLET,
    amount: 10800000,
    lots: ['S-1105-A', 'S-1106-B'],
    created: '2026-12-05 23:45'
  };

  global.ML = global.ML || {};
  global.ML.data = {
    asOf: AS_OF,
    lots: lots,
    pipeline: pipeline,
    oracles: oracles,
    escrow: escrow,
    payeeWallet: PAYEE_WALLET,
    passLimitRate: 0.5,
    passLimitRateMax: 0.6,
    programId: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
    rpc: 'https://api.devnet.solana.com',
    explorer: 'https://explorer.solana.com'
  };
})(window);
