// input: nums = [3,2,1,5,6,4], k = 2
// input: nums = [3,2,3,1,2,4,5,5,6], k = 4
// expected: 5
// expected: 4
class Solution {
public:
    int findKthLargest(vector<int>& nums, int k) {
        priority_queue<int, vector<int>, greater<int>> heap;  // min-heap of the k largest
        for (int x : nums) {
            heap.push(x);
            if (heap.size() > k) heap.pop();
        }
        return heap.top();
    }
};
