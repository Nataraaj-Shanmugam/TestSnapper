# Checkout with a new card

**Author:** QA team  
**Start Time:** 12/04/2026, 2:10 AM  
**End Time:** 12/04/2026, 2:10 AM  
**Test Case ID:** TC-208  
**Build:** 4.12  
**Environment:** Staging  
**Ticket:** QA-1412  
**Result:** FAILED — 8 passed, 1 failed, 0 not checked  
**Steps:** 11

---

### 1. Navigate to `https://shop.example.com/checkout/cart`
- **Result:** PASS

### 2. Click "Continue to Payment"
- **Result:** PASS

### 3. Navigate to `https://shop.example.com/checkout/payment`
- **Result:** PASS

### 4. Type "Jane Doe" in Full name
- **Result:** PASS

### 5. Type "••••••••" in Card number
- **Result:** PASS

### 6. Select "Canada" from Country
- **Result:** PASS

### 7. Manual screenshot

### 8. Click "Place order · CA$84.20"
- **Result:** PASS

### 9. Navigate to `https://shop.example.com/checkout/confirmation`
- **Result:** PASS

### 10. Manual screenshot

### 11. Confirmation shows the order total
- **Result:** FAIL — actual result: Shows "$0.00" instead of "CA$84.20"
