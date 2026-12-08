// input: nums = [1,3,-1,-3,5,3,6,7], k = 3
// input: nums = [1], k = 1
// expected: [3,3,5,5,6,7]
// expected: [1]
class Solution {
public:
    vector<int> maxSlidingWindow(vector<int>& nums, int k) {
        deque<int> dq;  // indexes, values decreasing from front to back
        vector<int> out;
        for (int i = 0; i < nums.size(); i++) {
            if (!dq.empty() && dq.front() == i - k) dq.pop_front();
            while (!dq.empty() && nums[dq.back()] < nums[i]) dq.pop_back();
            dq.push_back(i);
            if (i >= k - 1) out.push_back(nums[dq.front()]);
        }
        return out;
    }
};
