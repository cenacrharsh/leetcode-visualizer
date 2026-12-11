// input: head = [1,2,3,4,5]
// expected: [5,4,3,2,1]
class Solution {
public:
    ListNode* reverseList(ListNode* head) {
        ListNode* prev = nullptr;
        ListNode* curr = head;
        while (curr) {
            curr->next = prev;
            prev = curr;
            curr = curr->next;
        }
        return prev;
    }
};
