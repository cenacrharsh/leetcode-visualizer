// input: head = [1,2,3]
// expected: 6
struct ListNode {
    int val;
    ListNode* next;
    ListNode(int x) : val(x), next(nullptr) {}
};
class Solution {
public:
    int sum(ListNode* head) {
        int total = 0;
        for (ListNode* p = head; p; p = p->next) total += p->val;
        return total;
    }
};
